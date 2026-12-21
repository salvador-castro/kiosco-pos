import 'server-only'
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { serverEnv } from '../env'
import * as schema from './schema'

export type Db = PostgresJsDatabase<typeof schema>

// Kept on globalThis so `next dev` hot reloads don't open a new pool each time.
const global = globalThis as unknown as { kioscoDb?: Db }

/** The server's Postgres. Only the API talks to it: every query filters by comercio_id. */
export function db(): Db {
  global.kioscoDb ??= drizzle(postgres(serverEnv().DATABASE_URL, { max: 10 }), { schema })
  return global.kioscoDb
}

export * from './schema'
