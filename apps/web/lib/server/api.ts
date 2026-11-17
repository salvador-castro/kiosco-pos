import 'server-only'
import { ROLES, type Rol } from '@kiosco/shared'
import { unstable_rethrow } from 'next/navigation'
import { connection } from 'next/server'
import { createApiRoute, type AuthDeps, type PerfilRow } from './auth'
import { supabaseAdmin } from './supabase-admin'

export { ApiError, requireAuth, requirePermiso, type AuthContext } from './auth'

const isRol = (v: unknown): v is Rol => ROLES.includes(v as Rol)

export const supabaseAuthDeps: AuthDeps = {
  async verifyToken(token) {
    // Verifies signature against the project's JWKS (cached), falls back to Auth server.
    const { data, error } = await supabaseAdmin().auth.getClaims(token)
    if (error || !data) return null
    return data.claims
  },
  async findPerfil(userId) {
    const { data, error } = await supabaseAdmin()
      .from('perfiles')
      .select('id, comercio_id, rol, nombre, comercios!inner(id)')
      .eq('user_id', userId)
      .eq('activo', true)
      .is('deleted_at', null)
      .is('comercios.deleted_at', null)
      .maybeSingle()
    if (error) throw error
    if (!data || !isRol(data.rol)) return null
    return {
      id: data.id,
      comercio_id: data.comercio_id,
      rol: data.rol,
      nombre: data.nombre,
    } satisfies PerfilRow
  },
}

/**
 * Use for EVERY /api route handler:
 *
 *   export const POST = apiRoute({ permiso: 'catalogo.abm', body: schema }, async ({ auth, body }) => {
 *     await supabaseAdmin().from('productos').insert({ ...body, comercio_id: auth.comercioId })
 *   })
 */
export const apiRoute = createApiRoute(() => supabaseAuthDeps, {
  // Authenticated endpoints are always per-request: never prerender them.
  before: connection,
  rethrow: unstable_rethrow,
})
