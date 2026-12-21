/** Postgres error code and constraint, from postgres.js or PGlite (maybe wrapped by Drizzle). */
export function errorPg(err: unknown): { code: string; restriccion: string } | null {
  // postgres.js reports `constraint_name`, PGlite `constraint`; Drizzle may wrap it in `cause`.
  type ErrPg = { code?: string; constraint_name?: string; constraint?: string; cause?: ErrPg }
  const e = (err ?? {}) as ErrPg
  const pg = e.cause?.code ? e.cause : e
  if (typeof pg.code !== 'string' || !/^[0-9A-Z]{5}$/.test(pg.code)) return null
  return { code: pg.code, restriccion: pg.constraint_name ?? pg.constraint ?? '' }
}
