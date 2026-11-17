import { newId, PIN_MAX_INTENTOS } from '@kiosco/shared'
import { describe, expect, it } from 'vitest'
import { createTestDb } from '../testing'
import * as s from '../schema'
import { crearComercioInicial } from './comercio'
import { autorizarEncargado, estadoPinTerminal, intentarLogin, perfilesActivos } from './login'
import { DATOS_SETUP, fakePins } from './testing'

const T0 = new Date('2026-11-18T12:00:00.000Z')
const at = (ms: number) => new Date(T0.getTime() + ms)
const MIN = 60_000

async function setup() {
  const { db, sqlite } = createTestDb()
  const pins = fakePins(sqlite)
  const { terminal, admin } = await crearComercioInicial(db, pins, DATOS_SETUP, T0)
  const cajero = { id: newId(), nombre: 'ana', rol: 'cajero' as const }
  const inactivo = { id: newId(), nombre: 'Zoe', rol: 'cajero' as const }
  await db.batch([
    db.insert(s.perfiles).values({ ...cajero, pinHash: 'fake:4826' }),
    db.insert(s.perfiles).values({ ...inactivo, pinHash: 'fake:4826', activo: false }),
  ])
  sqlite.prepare('delete from outbox').run()
  const login = (perfilId: string, pin: string, ms = 0) =>
    intentarLogin(db, pins, { terminalId: terminal.id, perfilId, pin, now: at(ms) })
  return { db, sqlite, pins, terminal, admin, cajero, inactivo, login }
}

const eventos = (sqlite: ReturnType<typeof createTestDb>['sqlite']) =>
  sqlite
    .prepare('select tipo, perfil_id, detalle from eventos_seguridad order by ocurrido_en')
    .all() as { tipo: string; perfil_id: string | null; detalle: string }[]

describe('perfilesActivos', () => {
  it('lista activos ordenados por nombre, y filtra por rol', async () => {
    const { db, admin, cajero } = await setup()
    expect((await perfilesActivos(db)).map((p) => p.id)).toEqual([cajero.id, admin.id])
    expect(await perfilesActivos(db, ['admin', 'encargado'])).toEqual([admin])
  })
})

describe('intentarLogin', () => {
  it('PIN correcto → ok, evento pin_ok y outbox', async () => {
    const { sqlite, cajero, login } = await setup()
    expect(await login(cajero.id, '4826')).toEqual({ tipo: 'ok', perfil: cajero })
    expect(eventos(sqlite)).toEqual([
      { tipo: 'pin_ok', perfil_id: cajero.id, detalle: expect.stringContaining('"login"') },
    ])
    const outbox = sqlite.prepare('select tabla from outbox').all()
    expect(outbox).toEqual([{ tabla: 'eventos_seguridad' }])
  })

  it('el contador es por terminal: cambiar de usuario no lo resetea', async () => {
    const { db, sqlite, terminal, admin, cajero, login } = await setup()
    expect(await login(cajero.id, '1111', 0)).toEqual({ tipo: 'fallido', restantes: 4 })
    expect(await login(admin.id, '1111', 1000)).toEqual({ tipo: 'fallido', restantes: 3 })
    expect((await estadoPinTerminal(db, terminal.id)).fallosConsecutivos).toBe(2)
    expect(eventos(sqlite).map((e) => e.tipo)).toEqual(['pin_fallido', 'pin_fallido'])
  })

  it('5 fallos bloquean; bloqueada no verifica el PIN ni registra eventos', async () => {
    const { sqlite, pins, cajero, login } = await setup()
    for (let i = 0; i < PIN_MAX_INTENTOS - 1; i++) await login(cajero.id, '0000', i * 1000)
    expect(await login(cajero.id, '0000', 5000)).toEqual({ tipo: 'bloqueo', restanteMs: 5 * MIN })

    const antes = pins.verificaciones
    const r = await login(cajero.id, '4826', 6000)
    expect(r).toEqual({ tipo: 'bloqueado', restanteMs: 5 * MIN - 1000 })
    expect(pins.verificaciones).toBe(antes)
    expect(eventos(sqlite).at(-1)?.tipo).toBe('pin_bloqueo')
    expect(eventos(sqlite)).toHaveLength(PIN_MAX_INTENTOS)

    // After the lock expires the correct PIN works and resets the counters.
    expect((await login(cajero.id, '4826', 5000 + 5 * MIN)).tipo).toBe('ok')
  })

  it('perfil inactivo o inexistente cuenta como fallo', async () => {
    const { sqlite, inactivo, login } = await setup()
    expect(await login(inactivo.id, '4826')).toMatchObject({ tipo: 'fallido' })
    expect(await login('no-existe', '4826', 1000)).toMatchObject({ tipo: 'fallido', restantes: 3 })
    expect(eventos(sqlite).at(-1)?.perfil_id).toBeNull()
  })

  it('intentos simultáneos se serializan (no leen el mismo estado)', async () => {
    const { db, terminal, cajero, login } = await setup()
    await Promise.all(Array.from({ length: 3 }, (_, i) => login(cajero.id, '0000', i)))
    expect((await estadoPinTerminal(db, terminal.id)).fallosConsecutivos).toBe(3)
  })
})

describe('autorizarEncargado', () => {
  it('acepta admin/encargado y rechaza el PIN de un cajero, compartiendo el contador', async () => {
    const { db, sqlite, pins, terminal, admin, cajero } = await setup()
    const autorizar = (perfilId: string, pin: string) =>
      autorizarEncargado(db, pins, { terminalId: terminal.id, perfilId, pin, now: T0 })

    expect(await autorizar(cajero.id, '4826')).toMatchObject({ tipo: 'fallido', restantes: 4 })
    expect(await autorizar(admin.id, '482613')).toEqual({ tipo: 'ok', perfil: admin })
    expect(eventos(sqlite).map((e) => JSON.parse(e.detalle).motivo)).toEqual([
      'autorizacion',
      'autorizacion',
    ])
    expect((await estadoPinTerminal(db, terminal.id)).fallosConsecutivos).toBe(0)
  })
})
