import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'

// Applies the real migrations to an in-process Postgres (PGlite) and checks the
// constraints and triggers that the API relies on.

const COMERCIO = '0193a000-0000-7000-8000-000000000001'
const SEDE = '0193a000-0000-7000-8000-000000000301'
const CAJA = '0193a000-0000-7000-8000-000000000101'
const PERFIL = '0193a000-0000-7000-8000-000000000201'

let pg: PGlite

const err = async (q: string) => {
  try {
    await pg.exec(q)
  } catch (e) {
    return (e as Error).message
  }
  throw new Error(`no falló: ${q}`)
}

beforeAll(async () => {
  pg = new PGlite()
  await migrate(drizzle(pg), {
    migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)),
  })
  await pg.exec(`
    insert into comercios (id, razon_social) values ('${COMERCIO}', 'Kiosco Demo');
    insert into sedes (id, comercio_id, nombre, codigo) values ('${SEDE}', '${COMERCIO}', 'Medrano', 'MED');
    insert into cajas (id, comercio_id, sede_id, nombre, numero)
      values ('${CAJA}', '${COMERCIO}', '${SEDE}', 'Caja 1', 1);
    insert into perfiles (id, comercio_id, email, nombre, rol)
      values ('${PERFIL}', '${COMERCIO}', 'admin@demo.com', 'Admin', 'admin');
  `)
}, 30_000)

describe('migraciones del servidor', () => {
  it('UPDATE de una tabla sincronizable sube version y updated_at', async () => {
    const antes = await pg.query<{ updated_at: Date }>(
      `select updated_at from sedes where id = '${SEDE}'`,
    )
    await pg.exec(`update sedes set domicilio = 'Av. Medrano 951' where id = '${SEDE}'`)
    const despues = await pg.query<{ version: number; updated_at: Date }>(
      `select version, updated_at from sedes where id = '${SEDE}'`,
    )
    expect(despues.rows[0]!.version).toBe(2)
    expect(despues.rows[0]!.updated_at.getTime()).toBeGreaterThanOrEqual(
      antes.rows[0]!.updated_at.getTime(),
    )
  })

  it('eventos_seguridad es append-only', async () => {
    await pg.exec(`
      insert into eventos_seguridad (id, comercio_id, sede_id, caja_id, perfil_id, tipo, ocurrido_en)
      values ('0193a000-0000-7000-8000-000000000901', '${COMERCIO}', '${SEDE}', '${CAJA}',
              '${PERFIL}', 'pin_ok', now())
    `)
    expect(await err(`update eventos_seguridad set detalle = '{"x":1}'`)).toMatch(/append-only/)
  })

  it('eventos_panel es append-only', async () => {
    await pg.exec(
      `insert into eventos_panel (tipo, comercio_id) values ('login_ok', '${COMERCIO}')`,
    )
    expect(await err(`update eventos_panel set tipo = 'logout'`)).toMatch(/append-only/)
  })

  it('valida CUIT, código de sede y número de caja', async () => {
    expect(await err(`update comercios set cuit = '20-1111111-2'`)).toMatch(/comercios_cuit_chk/)
    expect(await err(`update sedes set codigo = 'med'`)).toMatch(/sedes_codigo_chk/)
    expect(
      await err(
        `insert into cajas (comercio_id, sede_id, nombre, numero) values ('${COMERCIO}', '${SEDE}', 'Caja 2', 1)`,
      ),
    ).toMatch(/cajas_numero_key/)
    expect(
      await err(
        `insert into cajas (comercio_id, sede_id, nombre, numero) values ('${COMERCIO}', '${SEDE}', 'CAJA 1', 2)`,
      ),
    ).toMatch(/cajas_nombre_key/)
  })

  it('perfiles: email en minúsculas y único, cajero con PIN', async () => {
    expect(
      await err(
        `insert into perfiles (comercio_id, email, nombre, rol) values ('${COMERCIO}', 'Otro@Demo.com', 'X', 'duenio')`,
      ),
    ).toMatch(/perfiles_email_chk/)
    expect(
      await err(
        `insert into perfiles (comercio_id, email, nombre, rol) values ('${COMERCIO}', 'admin@demo.com', 'X', 'duenio')`,
      ),
    ).toMatch(/perfiles_email_key/)
    expect(
      await err(
        `insert into perfiles (comercio_id, email, nombre, rol) values ('${COMERCIO}', 'caj@demo.com', 'X', 'cajero')`,
      ),
    ).toMatch(/perfiles_cajero_pin_chk/)
    expect(
      await err(
        `insert into perfiles (comercio_id, nombre, rol) values ('${COMERCIO}', 'X', 'encargado')`,
      ),
    ).toMatch(/perfiles_credencial_chk/)
  })

  it('una sola PC activa por caja', async () => {
    await pg.exec(
      `insert into dispositivos_caja (comercio_id, caja_id, token_hash) values ('${COMERCIO}', '${CAJA}', 'h1')`,
    )
    expect(
      await err(
        `insert into dispositivos_caja (comercio_id, caja_id, token_hash) values ('${COMERCIO}', '${CAJA}', 'h2')`,
      ),
    ).toMatch(/dispositivos_caja_activo_key/)
    await pg.exec(`update dispositivos_caja set revocado_en = now() where token_hash = 'h1'`)
    await pg.exec(
      `insert into dispositivos_caja (comercio_id, caja_id, token_hash) values ('${COMERCIO}', '${CAJA}', 'h2')`,
    )
  })
})
