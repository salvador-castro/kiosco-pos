import 'server-only'
import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import { unstable_rethrow } from 'next/navigation'
import { connection } from 'next/server'
import { createApiRoute, type AuthDeps } from './auth'
import { comercios, db, perfiles, sesiones } from './db'

export { ApiError, requireAuth, requirePermiso, type AuthContext } from './auth'

export const dbAuthDeps: AuthDeps = {
  async findSesion(tokenHash) {
    const [row] = await db()
      .select({
        perfilId: perfiles.id,
        comercioId: perfiles.comercioId,
        rol: perfiles.rol,
        nombre: perfiles.nombre,
        mfaVerificadaEn: sesiones.mfaVerificadaEn,
      })
      .from(sesiones)
      .innerJoin(perfiles, eq(perfiles.id, sesiones.perfilId))
      .innerJoin(comercios, eq(comercios.id, perfiles.comercioId))
      .where(
        and(
          eq(sesiones.tokenHash, tokenHash),
          isNull(sesiones.revocadaEn),
          gt(sesiones.expiraEn, sql`now()`),
          eq(sesiones.comercioId, perfiles.comercioId),
          eq(perfiles.activo, true),
          isNull(perfiles.deletedAt),
          isNull(comercios.deletedAt),
        ),
      )
      .limit(1)
    if (!row) return null
    const { mfaVerificadaEn, ...auth } = row
    return { ...auth, mfa: mfaVerificadaEn !== null }
  },
}

/**
 * Use for EVERY /api route handler:
 *
 *   export const POST = apiRoute({ permiso: 'catalogo.abm', body: schema }, async ({ auth, body }) => {
 *     await db().insert(productos).values({ ...body, comercioId: auth.comercioId })
 *   })
 */
export const apiRoute = createApiRoute(() => dbAuthDeps, {
  // Authenticated endpoints are always per-request: never prerender them.
  before: connection,
  rethrow: unstable_rethrow,
})
