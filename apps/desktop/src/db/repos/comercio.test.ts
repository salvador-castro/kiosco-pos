import { describe, expect, it } from 'vitest'
import { createTestDb } from '../testing'
import { cajaLocal, crearComercioInicial, datosSetupSchema } from './comercio'
import { CONFIG_DEFAULTS, leerConfig } from './config'
import { DATOS_SETUP, fakePins } from './testing'

const NOW = new Date('2026-11-18T12:00:00.000Z')

function setup() {
  const { db, sqlite } = createTestDb()
  return { db, sqlite, pins: fakePins(sqlite) }
}

const contar = (sqlite: ReturnType<typeof createTestDb>['sqlite'], tabla: string) =>
  (sqlite.prepare(`select count(*) as n from ${tabla}`).get() as { n: number }).n

describe('crearComercioInicial', () => {
  it('sin caja vinculada → primer arranque pendiente', async () => {
    const { db } = setup()
    expect(await cajaLocal(db)).toBeNull()
  })

  it('crea comercio, sede, caja, vinculación, admin, pin_estado, config y outbox en un batch', async () => {
    const { db, sqlite, pins } = setup()
    const r = await crearComercioInicial(db, pins, DATOS_SETUP, NOW)

    expect(await cajaLocal(db)).toEqual({
      id: r.caja.id,
      nombre: 'Caja 1',
      numero: 1,
      sede: { id: r.caja.sede.id, nombre: 'Medrano', codigo: 'MED' },
    })
    expect(sqlite.prepare('select domicilio from sedes').get()).toEqual({
      domicilio: 'Medrano 951',
    })
    expect(sqlite.prepare('select perfil_id from vinculacion').get()).toEqual({
      perfil_id: r.admin.id,
    })
    expect(r.admin).toMatchObject({ nombre: 'Diego', rol: 'admin' })

    const c = sqlite.prepare('select * from comercio').get() as Record<string, unknown>
    expect(c).toMatchObject({
      razon_social: 'Kiosco Demo',
      cuit: null,
      condicion_iva: null,
      domicilio: null,
      created_at: NOW.toISOString(),
    })
    const p = sqlite.prepare('select * from perfiles').get() as Record<string, unknown>
    expect(p).toMatchObject({ rol: 'admin', pin_hash: 'fake:482613', activo: 1 })
    expect(sqlite.prepare('select * from pin_estado').get()).toMatchObject({
      caja_id: r.caja.id,
      fallos_consecutivos: 0,
      bloqueado_hasta: null,
    })

    expect(await leerConfig(db)).toEqual(
      Object.fromEntries(Object.entries(CONFIG_DEFAULTS).map(([k, d]) => [k, d.valor])),
    )
    expect(contar(sqlite, 'config')).toBe(Object.keys(CONFIG_DEFAULTS).length)

    const outbox = sqlite
      .prepare('select tabla, entidad_id, payload from outbox order by tabla, entidad_id')
      .all() as { tabla: string; entidad_id: string; payload: string }[]
    const comercioOutbox = Object.values(CONFIG_DEFAULTS).filter((d) => d.ambito === 'comercio')
    expect(outbox.filter((o) => o.tabla === 'config')).toHaveLength(comercioOutbox.length)
    expect(outbox.map((o) => o.tabla)).toEqual(
      expect.arrayContaining(['comercios', 'sedes', 'cajas', 'perfiles']),
    )
    // Full snapshot with SQL column names.
    const perfilPayload = JSON.parse(outbox.find((o) => o.tabla === 'perfiles')?.payload ?? '{}')
    expect(perfilPayload).toMatchObject({
      id: r.admin.id,
      rol: 'admin',
      pin_hash: 'fake:482613',
      created_at: NOW.toISOString(),
      deleted_at: null,
      version: 1,
    })
  })

  it('una segunda ejecución falla y no deja nada a medias', async () => {
    const { db, sqlite, pins } = setup()
    await crearComercioInicial(db, pins, DATOS_SETUP, NOW)
    await expect(crearComercioInicial(db, pins, DATOS_SETUP, NOW)).rejects.toThrow(
      /ya está configurada/,
    )
    expect(contar(sqlite, 'cajas')).toBe(1)
    expect(contar(sqlite, 'comercio')).toBe(1)
  })

  it('dos envíos simultáneos: solo uno crea la caja (PK de config y vinculación)', async () => {
    const { db, sqlite, pins } = setup()
    const r = await Promise.allSettled([
      crearComercioInicial(db, pins, DATOS_SETUP, NOW),
      crearComercioInicial(db, pins, DATOS_SETUP, NOW),
    ])
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    expect(contar(sqlite, 'cajas')).toBe(1)
    expect(contar(sqlite, 'perfiles')).toBe(1)
  })

  it('valida los datos antes de tocar la base', async () => {
    const { db, sqlite, pins } = setup()
    const malo = {
      ...DATOS_SETUP,
      admin: { nombre: 'X', pin: '123456', pinConfirmacion: '123456' },
    }
    await expect(crearComercioInicial(db, pins, malo, NOW)).rejects.toThrow(/secuencia/)
    expect(contar(sqlite, 'cajas')).toBe(0)
  })
})

describe('comercio: datos fiscales opcionales (migración 0001)', () => {
  const insertar = (sqlite: ReturnType<typeof createTestDb>['sqlite'], cuit: string | null) =>
    sqlite
      .prepare("insert into comercio (id, razon_social, cuit) values (?, 'K', ?)")
      .run(`c-${cuit}`, cuit)

  it('acepta CUIT nulo o de 11 dígitos, y rechaza otro formato', () => {
    const { sqlite } = createTestDb()
    expect(() => insertar(sqlite, null)).not.toThrow()
    expect(() => insertar(sqlite, '20111111112')).not.toThrow()
    expect(() => insertar(sqlite, '2011111111')).toThrow(/CHECK/)
    expect(() => insertar(sqlite, '20-11111111-2')).toThrow(/CHECK/)
  })

  it('la condición frente al IVA sigue restringida cuando se carga', () => {
    const { sqlite } = createTestDb()
    const sql = "insert into comercio (id, razon_social, condicion_iva) values ('c', 'K', ?)"
    expect(() => sqlite.prepare(sql).run('cualquiera')).toThrow(/CHECK/)
  })
})

describe('datosSetupSchema', () => {
  const errores = (input: unknown) =>
    datosSetupSchema.safeParse(input).error?.issues.map((i) => [i.path.join('.'), i.message])

  it('no pide datos fiscales; código de sede en mayúsculas', () => {
    const r = datosSetupSchema.parse(DATOS_SETUP)
    expect(r.comercio).toEqual({ nombre: 'Kiosco Demo' })
    expect(r.sede).toEqual({
      nombre: 'Medrano',
      codigo: 'MED',
      domicilio: 'Medrano 951',
      razonSocial: null,
      cuit: null,
      condicionIva: null,
      ingresosBrutos: null,
      inicioActividades: null,
      puntoVenta: null,
    })
  })

  it('nombre del comercio y código de sede obligatorios', () => {
    const input = {
      ...DATOS_SETUP,
      comercio: { nombre: '  ' },
      sede: { nombre: 'X', codigo: '', domicilio: '' },
    }
    expect(errores(input)?.map(([campo]) => campo)).toEqual(['comercio.nombre', 'sede.codigo'])
  })

  it('PIN de admin corto, y confirmación distinta', () => {
    const corto = { ...DATOS_SETUP, admin: { nombre: 'A', pin: '4826', pinConfirmacion: '4826' } }
    expect(errores(corto)).toEqual([['admin.pin', expect.stringMatching(/entre 6 y 8/)]])
    const distinto = { ...DATOS_SETUP, admin: { ...DATOS_SETUP.admin, pinConfirmacion: '482614' } }
    expect(errores(distinto)).toEqual([['admin.pinConfirmacion', 'Los PIN no coinciden']])
  })

  it('número de caja fuera de rango', () => {
    const input = { ...DATOS_SETUP, caja: { nombre: 'Caja', numero: 0 } }
    expect(errores(input)).toEqual([['caja.numero', 'Entre 1 y 99']])
  })
})
