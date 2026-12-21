import { db } from '@/lib/server/db'
import {
  ApiError,
  borrarCookieSesion,
  contexto,
  dbAuthDeps,
  publicRoute,
  resolverSesion,
} from '@/lib/server/api'
import { cerrarSesion } from '@/lib/server/panel/sesion'

/** Revokes the current session (with or without MFA) and clears the cookie. */
export const POST = publicRoute(async (req) => {
  try {
    await cerrarSesion(db(), await resolverSesion(req, dbAuthDeps), contexto(req))
  } catch (err) {
    // Already invalid: nothing to revoke, the cookie is cleared anyway.
    if (!(err instanceof ApiError) || err.status !== 401) throw err
  }
  return Response.json({ ok: true }, { headers: { 'set-cookie': borrarCookieSesion() } })
})
