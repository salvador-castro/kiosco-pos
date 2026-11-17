import { invoke } from '@tauri-apps/api/core'
import { createDb, type DbTransport, type QueryResult, type Statement } from './proxy'

export interface DbInfo {
  path: string
  schema_version: number
  sqlite_version: string
  migration: {
    from_version: number
    to_version: number
    applied: string[]
    backup: string | null
  }
}

const tauriTransport: DbTransport = {
  query: (stmt: Statement) => invoke<QueryResult>('db_query', { stmt }),
  batch: (stmts: Statement[]) => invoke<QueryResult[]>('db_batch', { stmts }),
}

/** App-wide local database (SQLite in Rust, migrated at startup). */
export const db = createDb(tauriTransport)

/** Fails with the startup error (e.g. migration failure + backup path) if the DB is unavailable. */
export const dbInfo = () => invoke<DbInfo>('db_info')
