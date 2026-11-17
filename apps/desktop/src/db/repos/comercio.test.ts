import { describe, expect, it } from 'vitest'
import { createTestDb } from '../testing'
import { crearComercioInicial, datosSetupSchema, terminalLocal } from './comercio'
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
  it('sin terminal → primer arranque pendiente', async () => {
    const { db } = setup()
    expect(await terminalLocal(db)).toBeNull()
  })

  it('crea comercio, terminal, admin, pin_estado, config y outbox en un batch', async () => {
    const { db, sqlite, pins } = setup()
    const r = await crearComercioInicial(db, pins, DATOS_SETUP, NOW)

    expect(await terminalLocal(db)).toEqual({ id: r.terminal.id, nombre: 'Caja 1', numero: 1 })
    expect(r.admin).toMatchObject({ nombre: 'Diego', rol: 'admin' })

    const c = sqlite.prepare('select * from comercio').get() as Record<string, unknown>
    expect(c).toMatchObject({ cuit: '20111111112', domicilio: null, created_at: NOW.toISOString() })
    const p = sqlite.prepare('select * from perfiles').get() as Record<string, unknown>
    expect(p).toMatchObject({ rol: 'admin', pin_hash: 'fake:482613', activo: 1 })
    expect(sqlite.prepare('select * from pin_estado').get()).toMatchObject({
      terminal_id: r.terminal.id,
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
      expect.arrayContaining(['comercios', 'terminales', 'perfiles']),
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
    expect(contar(sqlite, 'terminal')).toBe(1)
    expect(contar(sqlite, 'comercio')).toBe(1)
  })

  it('dos envíos simultáneos: solo uno crea la terminal (PK de config)', async () => {
    const { db, sqlite, pins } = setup()
    const r = await Promise.allSettled([
      crearComercioInicial(db, pins, DATOS_SETUP, NOW),
      crearComercioInicial(db, pins, DATOS_SETUP, NOW),
    ])
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    expect(contar(sqlite, 'terminal')).toBe(1)
    expect(contar(sqlite, 'perfiles')).toBe(1)
  })

  it('valida los datos antes de tocar la base', async () => {
    const { db, sqlite, pins } = setup()
    const malo = {
      ...DATOS_SETUP,
      admin: { nombre: 'X', pin: '123456', pinConfirmacion: '123456' },
    }
    await expect(crearComercioInicial(db, pins, malo, NOW)).rejects.toThrow(/secuencia/)
    expect(contar(sqlite, 'terminal')).toBe(0)
  })
})

describe('datosSetupSchema', () => {
  const errores = (input: unknown) =>
    datosSetupSchema.safeParse(input).error?.issues.map((i) => [i.path.join('.'), i.message])

  it('acepta los datos válidos y normaliza CUIT y domicilio', () => {
    const r = datosSetupSchema.parse(DATOS_SETUP)
    expect(r.comercio.cuit).toBe('20111111112')
    expect(r.comercio.domicilio).toBeNull()
  })

  it('CUIT con dígito verificador incorrecto', () => {
    const input = { ...DATOS_SETUP, comercio: { ...DATOS_SETUP.comercio, cuit: '20111111113' } }
    expect(errores(input)).toEqual([['comercio.cuit', expect.stringMatching(/verificador/)]])
  })

  it('PIN de admin corto, y confirmación distinta', () => {
    const corto = { ...DATOS_SETUP, admin: { nombre: 'A', pin: '4826', pinConfirmacion: '4826' } }
    expect(errores(corto)).toEqual([['admin.pin', expect.stringMatching(/entre 6 y 8/)]])
    const distinto = { ...DATOS_SETUP, admin: { ...DATOS_SETUP.admin, pinConfirmacion: '482614' } }
    expect(errores(distinto)).toEqual([['admin.pinConfirmacion', 'Los PIN no coinciden']])
  })

  it('número de terminal fuera de rango', () => {
    const input = { ...DATOS_SETUP, terminal: { nombre: 'Caja', numero: 0 } }
    expect(errores(input)).toEqual([['terminal.numero', 'Entre 1 y 99']])
  })
})
