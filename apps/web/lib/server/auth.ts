import { can, type Permiso, type Rol } from '@kiosco/shared'
import type { z } from 'zod'

/**
 * Single entry point for API security.
 *
 * The API talks to Supabase with the secret key (service_role), which BYPASSES RLS. Therefore every
 * endpoint must:
 *   1. validate the Supabase JWT (requireAuth),
 *   2. take comercio_id and rol ONLY from `perfiles` (never from the request),
 *   3. check the permission (requirePermiso),
 *   4. reject any body/query that tries to set comercio_id.
 * `apiRoute()` does all four; use it for every route handler under /api.
 */

export interface AuthContext {
  userId: string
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

export interface PerfilRow {
  id: string
  comercio_id: string
  rol: Rol
  nombre: string
}

/** Injected I/O so the logic can be unit-tested without Supabase. */
export interface AuthDeps {
  /** Verifies the JWT signature/expiry and returns its claims, or null if invalid. */
  verifyToken(token: string): Promise<{ sub?: unknown; role?: unknown } | null>
  /** Active, non-deleted perfil (of a non-deleted comercio) for an auth user. */
  findPerfil(userId: string): Promise<PerfilRow | null>
}

function bearerToken(req: Request): string {
  const header = req.headers.get('authorization') ?? ''
  const match = /^Bearer\s+(\S+)$/i.exec(header)
  if (!match?.[1]) throw new ApiError(401, 'no_autenticado', 'Falta el token de acceso')
  return match[1]
}

export async function requireAuth(req: Request, deps: AuthDeps): Promise<AuthContext> {
  const token = bearerToken(req)
  // getClaims() throws (instead of returning an error) on malformed tokens: treat as invalid.
  const claims = await deps.verifyToken(token).catch(() => null)
  // Only accept real user sessions (rejects legacy anon/service JWTs and any non-user token).
  if (!claims || claims.role !== 'authenticated' || typeof claims.sub !== 'string') {
    throw new ApiError(401, 'token_invalido', 'Sesión inválida o vencida')
  }
  const perfil = await deps.findPerfil(claims.sub)
  if (!perfil) {
    throw new ApiError(403, 'sin_perfil', 'El usuario no tiene un perfil activo en ningún comercio')
  }
  return {
    userId: claims.sub,
    perfilId: perfil.id,
    comercioId: perfil.comercio_id,
    rol: perfil.rol,
    nombre: perfil.nombre,
  }
}

export function requirePermiso(auth: AuthContext, permiso: Permiso): void {
  if (!can({ rol: auth.rol }, permiso)) {
    throw new ApiError(403, 'sin_permiso', `Tu rol (${auth.rol}) no permite: ${permiso}`)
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
