import { permisosDe } from '@kiosco/shared'
import { eq } from 'drizzle-orm'
import { comercios, db } from '@/lib/server/db'
import { apiRoute } from '@/lib/server/api'

/** Current session: perfil, comercio and effective permissions. */
export const GET = apiRoute({}, async ({ auth }) => {
  const [comercio] = await db()
    .select({ razonSocial: comercios.razonSocial })
    .from(comercios)
    .where(eq(comercios.id, auth.comercioId))
  return Response.json({
    perfil: { id: auth.perfilId, nombre: auth.nombre, rol: auth.rol },
    comercio: { id: auth.comercioId, razonSocial: comercio?.razonSocial ?? '' },
    comercioId: auth.comercioId,
    permisos: permisosDe(auth.rol),
  })
})
