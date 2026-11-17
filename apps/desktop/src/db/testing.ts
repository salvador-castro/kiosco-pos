/**
 * Test-only transport: better-sqlite3 with the SAME migrations and the SAME result
 * contract as the Rust layer (src-tauri/src/db/mod.rs), so repository code can be
 * tested in Vitest without Tauri.
 */
import Database from 'better-sqlite3'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createDb, type DbTransport, type QueryResult, type Statement } from './proxy'

const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../src-tauri/migrations')

function toSqlite(v: unknown): unknown {
  if (typeof v === 'boolean') return v ? 1 : 0
  if (v !== null && typeof v === 'object') return JSON.stringify(v)
  return v
}

function exec(sqlite: Database.Database, { sql, params, method }: Statement): QueryResult {
  const stmt = sqlite.prepare(sql)
  const args = params.map(toSqlite)
  if (method === 'run' || !stmt.reader) {
    stmt.run(...args)
    return { rows: [] }
  }
  stmt.raw(true)
  if (method === 'get') return { rows: stmt.get(...args) ?? null }
  return { rows: stmt.all(...args) }
}

export function createTestDb() {
  const sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  for (const file of readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    sqlite.exec(readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'))
  }
  const transport: DbTransport = {
    query: async (s) => exec(sqlite, s),
    batch: async (stmts) => sqlite.transaction(() => stmts.map((s) => exec(sqlite, s)))(),
  }
  return { db: createDb(transport), sqlite }
}
