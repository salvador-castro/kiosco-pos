import { newId } from '@kiosco/shared'
import { getTableColumns } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'
import type { Db } from '../proxy'
import { outbox } from '../schema'

/** ISO-8601 UTC with milliseconds, the format of every SQLite timestamp. */
export const iso = (d: Date) => d.toISOString()

/** Hashing/verification lives in Rust (`pin_hash`, `pin_verificar`); injected for tests. */
export interface PinService {
  hash(pin: string): Promise<string>
  /** True only if the perfil is active and the PIN matches its stored hash. */
  verificar(perfilId: string, pin: string): Promise<boolean>
}

/** Drizzle-style values (camelCase) → row keyed by SQL column names (snake_case). */
export function filaSql<T extends SQLiteTable>(
  table: T,
  values: Partial<T['$inferInsert']>,
): Record<string, unknown> {
  const fila: Record<string, unknown> = {}
  for (const [key, col] of Object.entries(getTableColumns(table))) {
    if (key in values) fila[col.name] = (values as Record<string, unknown>)[key]
  }
  return fila
}

/** Outbox insert for a full-row snapshot. Must go in the SAME batch as the write. */
export function insertOutbox<T extends SQLiteTable>(
  db: Db,
  tabla: string,
  entidadId: string,
  table: T,
  values: T['$inferInsert'],
  now: Date,
) {
  return db.insert(outbox).values({
    id: newId(),
    tabla,
    entidadId,
    payload: filaSql(table, values),
    createdAt: iso(now),
  })
}

/**
 * Serializes async critical sections per key (read state → verify → write), so two PIN
 * attempts fired at once can't both read the same lockout state.
 */
const colas = new WeakMap<object, Promise<unknown>>()
export function enSerie<T>(clave: object, fn: () => Promise<T>): Promise<T> {
  const previa = colas.get(clave) ?? Promise.resolve()
  const actual = previa.then(fn, fn)
  colas.set(
    clave,
    actual.catch(() => undefined),
  )
  return actual
}
