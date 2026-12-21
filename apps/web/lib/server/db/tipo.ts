import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import type * as schema from './schema'

/** Any Drizzle Postgres database with our schema: postgres.js in the app, PGlite in tests. */
export type DbLike = PgDatabase<PgQueryResultHKT, typeof schema>
