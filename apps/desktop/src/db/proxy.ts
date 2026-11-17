import { drizzle, type SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy'
import * as schema from './schema'

export type Method = 'run' | 'all' | 'values' | 'get'
export interface Statement {
  sql: string
  params: unknown[]
  method: Method
}
/** `get` → one row (array of values) or null; others → array of rows. */
export interface QueryResult {
  rows: unknown
}

export interface DbTransport {
  query(stmt: Statement): Promise<QueryResult>
  /** Runs every statement in ONE transaction (all-or-nothing). */
  batch(stmts: Statement[]): Promise<QueryResult[]>
}

export type Db = SqliteRemoteDatabase<typeof schema>

/**
 * Drizzle over a transport (Tauri commands in the app, better-sqlite3 in tests).
 *
 * Use `db.batch([...])` for anything that must be atomic. `db.transaction()` is disabled:
 * Drizzle's proxy sends BEGIN/COMMIT as separate calls over a shared connection, so any
 * UI query running in between would silently join the transaction.
 */
export function createDb(transport: DbTransport): Db {
  const db = drizzle(
    async (sql, params, method) =>
      (await transport.query({ sql, params, method })) as { rows: unknown[] },
    async (stmts) => (await transport.batch(stmts)) as { rows: unknown[] }[],
    { schema },
  )
  db.transaction = () => {
    throw new Error('db.transaction() no está soportado: usá db.batch([...]) (atómico)')
  }
  return db
}
