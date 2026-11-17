import type Database from 'better-sqlite3'
import type { DatosSetupInput } from './comercio'
import type { PinService } from './comun'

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
  comercio: {
    razonSocial: 'Kiosco Demo',
    cuit: '20-11111111-2',
    condicionIva: 'monotributo',
    domicilio: '',
  },
  terminal: { nombre: 'Caja 1', numero: 1 },
  admin: { nombre: 'Diego', pin: '482613', pinConfirmacion: '482613' },
}
