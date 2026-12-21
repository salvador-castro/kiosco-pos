import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { fileURLToPath } from 'node:url'
import * as schema from '../lib/server/db/schema'
import type { DbLike } from '../lib/server/db/tipo'

/** In-process Postgres with the real migrations applied (one per test file). */
export async function crearDbPrueba(): Promise<{ db: DbLike; pg: PGlite }> {
  const pg = new PGlite()
  const db = drizzle(pg, { schema })
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) })
  return { db: db as unknown as DbLike, pg }
}
