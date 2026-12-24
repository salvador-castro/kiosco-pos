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

  it('cambio_tx marca la transacción que escribió la fila', async () => {
    const tx = async () =>
      Number(
        (await pg.query<{ c: string }>(`select cambio_tx::text c from sedes where id = '${SEDE}'`))
          .rows[0]!.c,
      )
    await pg.exec(`update sedes set domicilio = 'Medrano 951' where id = '${SEDE}'`)
    const primero = await tx()
    await pg.exec(`update sedes set domicilio = 'Medrano 952' where id = '${SEDE}'`)
    expect(primero).toBeGreaterThan(0)
    expect(await tx()).toBeGreaterThan(primero)
  })

  it('un updated_at explícito (el de la caja) se respeta; si no, now()', async () => {
    await pg.exec(
      `update sedes set domicilio = 'x', updated_at = '2026-01-01T00:00:00Z' where id = '${SEDE}'`,
    )
    const r = await pg.query<{ updated_at: Date }>(
      `select updated_at from sedes where id = '${SEDE}'`,
    )
    expect(r.rows[0]!.updated_at.toISOString()).toBe('2026-01-01T00:00:00.000Z')
    await pg.exec(`update sedes set domicilio = 'y' where id = '${SEDE}'`)
    const r2 = await pg.query<{ updated_at: Date }>(
      `select updated_at from sedes where id = '${SEDE}'`,
    )
    expect(r2.rows[0]!.updated_at.getFullYear()).toBeGreaterThan(2026 - 1)
    expect(r2.rows[0]!.updated_at.toISOString()).not.toBe('2026-01-01T00:00:00.000Z')
  })

  it('las claves compuestas impiden apuntar a filas de otro comercio', async () => {
    const OTRO = '0193a000-0000-7000-8000-000000000002'
    await pg.exec(`
      insert into comercios (id, razon_social) values ('${OTRO}', 'Otro');
      insert into categorias (id, comercio_id, nombre)
        values ('0193a000-0000-7000-8000-00000000c001', '${OTRO}', 'Ajena');
    `)
    expect(
      await err(`
        insert into productos (comercio_id, nombre, precio_venta, categoria_id)
        values ('${COMERCIO}', 'Alfajor', 100, '0193a000-0000-7000-8000-00000000c001')`),
    ).toMatch(/productos_categoria_fk/)
  })

  it('movimientos de stock, historial y renglones de venta son append-only', async () => {
    const PROD = '0193a000-0000-7000-8000-00000000d001'
    await pg.exec(`
      insert into productos (id, comercio_id, nombre, precio_venta) values ('${PROD}', '${COMERCIO}', 'Chicle', 50);
      insert into movimientos_stock (id, comercio_id, producto_id, sede_id, tipo, cantidad, created_at)
        values ('0193a000-0000-7000-8000-00000000d101', '${COMERCIO}', '${PROD}', '${SEDE}', 'compra', 1000, now());
    `)
    expect(await err(`update movimientos_stock set cantidad = 2000`)).toMatch(/append-only/)
    await pg.exec(`
      insert into historial_precios (id, comercio_id, producto_id, precio_nuevo, created_at)
        values ('0193a000-0000-7000-8000-00000000d201', '${COMERCIO}', '${PROD}', 50, now());
    `)
    expect(await err(`update historial_precios set motivo = 'x'`)).toMatch(/append-only/)
  })

  it('vales y sus pagos: append-only, marcan cambio_tx y un pago no puede ser otro vale', async () => {
    const T = '0193a000-0000-7000-8000-00000000e001'
    const V = '0193a000-0000-7000-8000-00000000e002'
    const VALE = '0193a000-0000-7000-8000-00000000e003'
    await pg.exec(`
      insert into turnos (id, comercio_id, sede_id, caja_id, numero, perfil_id, abierto_en)
        values ('${T}', '${COMERCIO}', '${SEDE}', '${CAJA}', 1, '${PERFIL}', now());
      insert into ventas (id, comercio_id, sede_id, caja_id, turno_id, perfil_id, numero, fecha, subtotal, total)
        values ('${V}', '${COMERCIO}', '${SEDE}', '${CAJA}', '${T}', '${PERFIL}', 1, now(), 700, 700);
      insert into venta_pagos (id, comercio_id, venta_id, medio, monto, created_at)
        values ('0193a000-0000-7000-8000-00000000e004', '${COMERCIO}', '${V}', 'vale', 700, now());
      insert into vales (id, comercio_id, sede_id, caja_id, venta_id, numero, perfil_id, monto, created_at)
        values ('${VALE}', '${COMERCIO}', '${SEDE}', '${CAJA}', '${V}', 'MED-C01-000001', '${PERFIL}', 700, now());
      insert into cobros_vale (id, comercio_id, sede_id, caja_id, vale_id, turno_id, perfil_id, medio, monto, created_at)
        values ('0193a000-0000-7000-8000-00000000e005', '${COMERCIO}', '${SEDE}', '${CAJA}', '${VALE}', '${T}', '${PERFIL}', 'efectivo', 300, now());
    `)
    const r = await pg.query<{ tx: string }>(`select cambio_tx::text as tx from vales`)
    expect(Number(r.rows[0]!.tx)).toBeGreaterThan(0)
    expect(await err(`update vales set monto = 1`)).toMatch(/append-only/)
    expect(await err(`update cobros_vale set monto = 1`)).toMatch(/append-only/)
    expect(
      await err(`
        insert into cobros_vale (id, comercio_id, sede_id, caja_id, vale_id, turno_id, perfil_id, medio, monto, created_at)
        values ('0193a000-0000-7000-8000-00000000e006', '${COMERCIO}', '${SEDE}', '${CAJA}', '${VALE}', '${T}', '${PERFIL}', 'vale', 300, now())`),
    ).toMatch(/cobros_vale_monto_chk/)
  })
  it('envíos y recepciones: cambio_tx, append-only y el stock recibido apunta a su recepción', async () => {
    const P = '0193a000-0000-7000-8000-00000000f001'
    const E = '0193a000-0000-7000-8000-00000000f002'
    const R = '0193a000-0000-7000-8000-00000000f003'
    await pg.exec(`
      insert into productos (id, comercio_id, nombre, precio_venta) values ('${P}', '${COMERCIO}', 'Alfajor', 100);
      insert into envios (id, comercio_id, sede_id, numero, perfil_id) values ('${E}', '${COMERCIO}', '${SEDE}', 1, '${PERFIL}');
      insert into envio_items (id, comercio_id, sede_id, envio_id, producto_id, cantidad)
        values ('0193a000-0000-7000-8000-00000000f004', '${COMERCIO}', '${SEDE}', '${E}', '${P}', 1000);
      insert into recepciones (id, comercio_id, sede_id, caja_id, envio_id, perfil_id, created_at)
        values ('${R}', '${COMERCIO}', '${SEDE}', '${CAJA}', '${E}', '${PERFIL}', now());
      insert into movimientos_stock (id, comercio_id, producto_id, sede_id, tipo, cantidad, recepcion_id, created_at)
        values ('0193a000-0000-7000-8000-00000000f005', '${COMERCIO}', '${P}', '${SEDE}', 'recepcion', 1000, '${R}', now());
    `)
    const r = await pg.query<{ tx: string; v: number }>(
      `select cambio_tx::text as tx, version as v from envios`,
    )
    expect(Number(r.rows[0]!.tx)).toBeGreaterThan(0)
    await pg.exec(`update envios set estado = 'recibido'`)
    const r2 = await pg.query<{ v: number }>(`select version as v from envios`)
    expect(r2.rows[0]!.v).toBe(2)
    expect(await err(`update recepciones set notas = 'x'`)).toMatch(/append-only/)
    expect(await err(`update envio_items set cantidad = 1`)).toMatch(/append-only/)
    expect(
      await err(`
        insert into recepciones (id, comercio_id, sede_id, caja_id, envio_id, perfil_id, created_at)
        values ('0193a000-0000-7000-8000-00000000f006', '${COMERCIO}', '${SEDE}', '${CAJA}', '${E}', '${PERFIL}', now())`),
    ).toMatch(/recepciones_envio_key/)
    expect(
      await err(`
        insert into movimientos_stock (id, comercio_id, producto_id, sede_id, tipo, cantidad, created_at)
        values ('0193a000-0000-7000-8000-00000000f007', '${COMERCIO}', '${P}', '${SEDE}', 'recepcion', 1000, now())`),
    ).toMatch(/movimientos_stock_recepcion_chk/)
  })
  it('comprobantes: cambio_tx, versión y checks de CAE y número', async () => {
    const T = '0193a000-0000-7000-8000-00000000f101'
    const V = '0193a000-0000-7000-8000-00000000f102'
    await pg.exec(`
      insert into turnos (id, comercio_id, sede_id, caja_id, numero, perfil_id, abierto_en)
        values ('${T}', '${COMERCIO}', '${SEDE}', '${CAJA}', 9, '${PERFIL}', now());
      insert into ventas (id, comercio_id, sede_id, caja_id, turno_id, perfil_id, numero, fecha, subtotal, total)
        values ('${V}', '${COMERCIO}', '${SEDE}', '${CAJA}', '${T}', '${PERFIL}', 99, now(), 100, 100);
    `)
    const ins = (id: string, tipo = 6, estado = 'pendiente') =>
      `insert into comprobantes (id, comercio_id, sede_id, caja_id, venta_id, ambiente, cuit, punto_venta, tipo, total, neto, iva, alicuotas, estado)
        values ('${id}', '${COMERCIO}', '${SEDE}', '${CAJA}', '${V}', 'homologacion', '20123456786', 3, ${tipo}, 100, 83, 17, '[]', '${estado}')`
    expect(await err(ins('0193a000-0000-7000-8000-00000000f103', 6, 'autorizado'))).toMatch(
      /comprobantes_autorizado_chk/,
    )
    expect(await err(ins('0193a000-0000-7000-8000-00000000f104', 2))).toMatch(
      /comprobantes_tipo_chk/,
    )
    await pg.exec(ins('0193a000-0000-7000-8000-00000000f105'))
    // One invoice per sale.
    expect(await err(ins('0193a000-0000-7000-8000-00000000f106'))).toMatch(
      /comprobantes_factura_key/,
    )
    expect(await err(`update comprobantes set estado = 'en_proceso'`)).toMatch(
      /comprobantes_numero_chk/,
    )
    await pg.exec(`update comprobantes set estado = 'en_proceso', numero = 1, fecha = current_date`)
    const r = await pg.query<{ tx: string; v: number }>(
      `select cambio_tx::text as tx, version as v from comprobantes`,
    )
    expect(Number(r.rows[0]!.tx)).toBeGreaterThan(0)
    expect(r.rows[0]!.v).toBe(2)
  })
})
