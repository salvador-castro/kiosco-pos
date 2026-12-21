import 'server-only'
import { unstable_rethrow } from 'next/navigation'
import { connection } from 'next/server'
import { createApiRoute, errorResponse, type AuthDeps } from './auth'
import { db } from './db'
import { buscarSesion, type Contexto } from './panel/sesion'
import { COOKIE_SESION } from './tokens'

export {
  ApiError,
  assertMismoOrigen,
  parseBody,
  requireAuth,
  requirePermiso,
  resolverSesion,
  type AuthContext,
} from './auth'

export const dbAuthDeps: AuthDeps = {
  findSesion: (tokenHash) => buscarSesion(db(), tokenHash),
}

/**
 * Use for EVERY authenticated /api route handler:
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

/** Login steps (no full session yet): same error mapping as apiRoute, no auth. */
export function publicRoute(handler: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    try {
      await connection()
      return await handler(req)
    } catch (err) {
      unstable_rethrow(err)
      return errorResponse(err)
    }
  }
}

/** Client IP as nginx forwards it (X-Real-IP), plus user agent and the current time. */
export function contexto(req: Request): Contexto {
  const ip =
    req.headers.get('x-real-ip') ??
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    null
  return { ip, userAgent: req.headers.get('user-agent'), ahora: new Date() }
}

/** Session cookie: httpOnly, SameSite=Lax, Secure in production (behind HTTPS). */
export function cookieSesion(token: string, expiraEn: Date): string {
  const partes = [
    `${COOKIE_SESION}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Expires=${expiraEn.toUTCString()}`,
  ]
  if (process.env.NODE_ENV === 'production') partes.push('Secure')
  return partes.join('; ')
}

export function borrarCookieSesion(): string {
  return cookieSesion('', new Date(0))
}
