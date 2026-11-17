import type Database from 'better-sqlite3'
import type { DatosSetupInput } from './comercio'
import type { Actor, PinService } from './comun'

/**
 * Test double of the Rust PIN commands: "hash" is reversible, but verification reads the
 * stored hash with the same rules (active, not deleted). bcrypt itself is tested in Rust.
 */
export function fakePins(sqlite: Database.Database): PinService & { verificaciones: number } {
  const svc = {
    verificaciones: 0,
    hash: async (pin: string) => `fake:${pin}`,
    verificar: async (perfilId: string, pin: string) => {
      svc.verificaciones++
      const fila = sqlite
        .prepare('select pin_hash from perfiles where id = ? and activo = 1 and deleted_at is null')
        .get(perfilId) as { pin_hash: string } | undefined
      return fila?.pin_hash === `fake:${pin}`
    },
  }
  return svc
}

export const DATOS_SETUP: DatosSetupInput = {
  comercio: { nombre: 'Kiosco Demo' },
  sede: { nombre: 'Medrano', codigo: 'med', domicilio: 'Medrano 951' },
  caja: { nombre: 'Caja 1', numero: 1 },
  admin: { nombre: 'Diego', pin: '482613', pinConfirmacion: '482613' },
}

/** Fresh DB after the first-run wizard, with the admin as the acting user. */
export async function setupConAdmin(now = new Date('2026-11-18T12:00:00.000Z')) {
  const { createTestDb } = await import('../testing')
  const { crearComercioInicial } = await import('./comercio')
  const { db, sqlite } = createTestDb()
  const pins = fakePins(sqlite)
  const { caja, admin } = await crearComercioInicial(db, pins, DATOS_SETUP, now)
  sqlite.prepare('delete from outbox').run()
  const actor: Actor = { perfilId: admin.id, cajaId: caja.id, sedeId: caja.sede.id }
  const contar = (tabla: string, where = '1 = 1') =>
    (sqlite.prepare(`select count(*) as n from ${tabla} where ${where}`).get() as { n: number }).n
  /** A second sede with one caja (for multi-sede tests). */
  const otraSede = async () => {
    const { crearSede, crearCaja } = await import('./sedes')
    const sedeId = await crearSede(db, actor, { nombre: 'Campus', codigo: 'CAM', domicilio: '' })
    const cajaId = await crearCaja(db, actor, sedeId, { nombre: 'Caja 3', numero: 3 })
    return { sedeId, cajaId }
  }
  return { db, sqlite, pins, caja, admin, actor, contar, otraSede }
}
