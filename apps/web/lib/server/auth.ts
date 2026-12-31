import { can, type Permiso, type Rol } from '@kiosco/shared'
import { z } from 'zod'
import { COOKIE_SESION, hashToken } from './tokens'

/**
 * Single entry point for API security.
 *
 * The API is the only client of the server's Postgres (no RLS). Therefore every endpoint must:
 *   1. resolve the session from its opaque token (Bearer header or the panel cookie),
 *   2. take comercio_id and rol ONLY from the session's perfil (never from the request),
 *   3. check the permission (requirePermiso),
 *   4. reject any body/query that tries to set comercio_id.
 * `apiRoute()` does all four; use it for every route handler under /api.
 */

export interface AuthContext {
  perfilId: string
  comercioId: string
  rol: Rol
  nombre: string
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/** A live session: not revoked, not expired, active perfil of a non-deleted comercio. */
export interface SesionRow extends AuthContext {
  sesionId: string
  email: string | null
  /** TOTP verified in this session. */
  mfa: boolean
}

/** Injected I/O so the logic can be unit-tested without a database. */
export interface AuthDeps {
  findSesion(tokenHash: string): Promise<SesionRow | null>
}

/** Where the token came from: cookie requests get CSRF checks. */
type Origen = 'bearer' | 'cookie'

function leerCookie(req: Request, nombre: string): string | undefined {
  for (const parte of (req.headers.get('cookie') ?? '').split(';')) {
    const i = parte.indexOf('=')
    if (i > 0 && parte.slice(0, i).trim() === nombre) return parte.slice(i + 1).trim()
  }
  return undefined
}

function tokenDeSesion(req: Request): { token: string; origen: Origen } {
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')
  if (match?.[1]) return { token: match[1], origen: 'bearer' }
  const cookie = leerCookie(req, COOKIE_SESION)
  if (cookie) return { token: cookie, origen: 'cookie' }
  throw new ApiError(401, 'no_autenticado', 'Falta iniciar sesión')
}

/**
 * Cookie-authenticated writes must come from our own pages: the browser always sends
 * `Origin` on cross-site POSTs, so it has to match the host the request was sent to.
 */
export function assertMismoOrigen(req: Request): void {
  if (req.method === 'GET' || req.method === 'HEAD') return
  const origin = req.headers.get('origin')
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
  let originHost: string | null = null
  try {
    originHost = origin ? new URL(origin).host : null
  } catch {
    originHost = null
  }
  if (!originHost || !host || originHost !== host) {
    throw new ApiError(403, 'origen_invalido', 'Origen de la solicitud no permitido')
  }
}

/** The live session of the request, with or without MFA (login steps and logout use it). */
export async function resolverSesion(req: Request, deps: AuthDeps): Promise<SesionRow> {
  const { token, origen } = tokenDeSesion(req)
  if (token.length > 128) throw new ApiError(401, 'sesion_invalida', 'Sesión inválida o vencida')
  if (origen === 'cookie') assertMismoOrigen(req)
  const sesion = await deps.findSesion(hashToken(token))
  if (!sesion) throw new ApiError(401, 'sesion_invalida', 'Sesión inválida o vencida')
  return sesion
}

export async function requireAuth(req: Request, deps: AuthDeps): Promise<AuthContext> {
  const sesion = await resolverSesion(req, deps)
  if (!sesion.mfa) {
    throw new ApiError(401, 'mfa_requerida', 'Falta verificar el código de la app de autenticación')
  }
  return {
    perfilId: sesion.perfilId,
    comercioId: sesion.comercioId,
    rol: sesion.rol,
    nombre: sesion.nombre,
  }
}

export function requirePermiso(auth: AuthContext, permiso: Permiso): void {
  if (!can({ rol: auth.rol }, permiso)) {
    // User-facing message stays free of internal role/permission slugs; the slug goes in details.
    throw new ApiError(403, 'sin_permiso', 'Tu usuario no tiene permiso para hacer esto.', {
      permiso,
    })
  }
}

const COMERCIO_KEY = /^comercio_?id$/i

/** Rejects payloads that try to choose the tenant. comercio_id always comes from AuthContext. */
export function assertSinComercioId(value: unknown, path = 'body'): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertSinComercioId(v, `${path}[${i}]`))
  } else if (value !== null && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) {
      if (COMERCIO_KEY.test(key)) {
        throw new ApiError(
          400,
          'comercio_id_no_permitido',
          `${path}.${key} no se acepta: el comercio sale de la sesión`,
        )
      }
      assertSinComercioId(v, `${path}.${key}`)
    }
  }
}

function assertQuerySinComercioId(req: Request): void {
  for (const key of new URL(req.url).searchParams.keys()) {
    if (COMERCIO_KEY.test(key)) {
      throw new ApiError(400, 'comercio_id_no_permitido', `?${key} no se acepta`)
    }
  }
}

export async function parseBody<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    throw new ApiError(400, 'json_invalido', 'El cuerpo no es JSON válido')
  }
  assertSinComercioId(raw)
  const result = schema.safeParse(raw)
  if (!result.success) {
    throw new ApiError(400, 'validacion', 'Datos inválidos', result.error.issues)
  }
  return result.data
}

export function errorResponse(err: unknown): Response {
  if (err instanceof ApiError) {
    return Response.json(
      { error: { code: err.code, message: err.message, details: err.details } },
      { status: err.status },
    )
  }
  // A ZodError thrown by a `.parse()` inside a handler (e.g. a role-dependent PIN schema that
  // can only be built after a DB lookup) is a validation failure, not a server fault: map it to
  // the same 400 `parseBody` returns, so the client shows the first issue instead of a 500.
  if (err instanceof z.ZodError) {
    return errorResponse(new ApiError(400, 'validacion', 'Datos inválidos', err.issues))
  }
  console.error('[api] error no controlado', err)
  return Response.json(
    { error: { code: 'error_interno', message: 'Error interno del servidor' } },
    { status: 500 },
  )
}

type RouteParams = { params: Promise<Record<string, string | string[]>> }

interface RouteOptions<S extends z.ZodType | undefined> {
  /** Required permission. Omit only for endpoints any active perfil may use. */
  permiso?: Permiso
  /** Zod schema for the JSON body. Must NOT contain comercio_id. */
  body?: S
}

interface HandlerArgs<B> {
  req: Request
  auth: AuthContext
  body: B
  params: Record<string, string | string[]>
}

interface FrameworkHooks {
  /** Runs first in every request (e.g. Next's `connection()` to opt out of prerendering). */
  before?: () => Promise<void>
  /** Re-throws framework control-flow errors before they are mapped to a 500. */
  rethrow?: (err: unknown) => void
}

/** Builds a route handler with auth + permission + body validation + error mapping. */
export function createApiRoute(getDeps: () => AuthDeps, hooks: FrameworkHooks = {}) {
  return function apiRoute<S extends z.ZodType | undefined = undefined>(
    options: RouteOptions<S>,
    handler: (
      args: HandlerArgs<S extends z.ZodType ? z.infer<S> : undefined>,
    ) => Promise<Response> | Response,
  ) {
    return async (req: Request, ctx?: RouteParams): Promise<Response> => {
      try {
        await hooks.before?.()
        const auth = await requireAuth(req, getDeps())
        if (options.permiso) requirePermiso(auth, options.permiso)
        assertQuerySinComercioId(req)
        const body = (
          options.body ? await parseBody(req, options.body) : undefined
        ) as S extends z.ZodType ? z.infer<S> : undefined
        const params = ctx ? await ctx.params : {}
        return await handler({ req, auth, body, params })
      } catch (err) {
        hooks.rethrow?.(err)
        return errorResponse(err)
      }
    }
  }
}
