import { permisosDe } from '@kiosco/shared'
import { apiRoute } from '@/lib/server/api'

/** Current session: perfil, comercio and effective permissions. */
export const GET = apiRoute({}, ({ auth }) =>
  Response.json({
    perfil: { id: auth.perfilId, nombre: auth.nombre, rol: auth.rol },
    comercioId: auth.comercioId,
    permisos: permisosDe(auth.rol),
  }),
)
