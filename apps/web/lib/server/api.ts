import 'server-only'
import { unstable_rethrow } from 'next/navigation'
import { connection } from 'next/server'
import { z } from 'zod'
import { ApiError, assertSinComercioId, createApiRoute, errorResponse, type AuthDeps } from './auth'
import { db } from './db'
import { buscarSesion, type Contexto } from './panel/sesion'
import {
  buscarDispositivo,
  marcarUso,
  versionDeUserAgent,
  type Dispositivo,
} from './panel/vincular'
import { COOKIE_SESION, hashToken } from './tokens'

// Validation errors in Spanish: apiRoute → parseBody → zod issues reach the UI as the toast text.
z.config(z.locales.es())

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

/** Header sent by the desktop app (from Rust): tokens go in the JSON body, not in a cookie. */
export const HEADER_CLIENTE = 'x-kiosco-cliente'

/**
 * True for the desktop app. Browsers can't send a custom header cross-site without a CORS
 * preflight, which this API never answers, so it also marks the request as non-CSRF.
 */
export const esClienteCaja = (req: Request) => req.headers.get(HEADER_CLIENTE) === 'caja'

/**
 * Routes called by a linked caja with its device token (Bearer). comercio, sede and caja
 * come from the device, never from the request.
 */
export function cajaRoute(
  handler: (args: { req: Request; caja: Dispositivo }) => Promise<Response>,
) {
  return publicRoute(async (req) => {
    const match = /^Bearer\s+(\S{1,128})$/i.exec(req.headers.get('authorization') ?? '')
    if (!match?.[1]) throw new ApiError(401, 'no_autenticado', 'Falta el token de la caja')
    const caja = await buscarDispositivo(db(), hashToken(match[1]))
    if (!caja) {
      throw new ApiError(401, 'dispositivo_revocado', 'Esta PC ya no está vinculada a una caja')
    }
    for (const key of new URL(req.url).searchParams.keys())
      assertSinComercioId({ [key]: 1 }, 'query')
    await marcarUso(db(), caja, versionDeUserAgent(req.headers.get('user-agent')))
    return handler({ req, caja })
  })
}
