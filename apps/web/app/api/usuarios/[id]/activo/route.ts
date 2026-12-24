import { z } from 'zod'
import { ApiError, apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { cambiarActivoUsuario } from '@/lib/server/panel/usuarios'

const cuerpo = z.object({ activo: z.boolean() })

export const POST = apiRoute(
  { permiso: 'usuarios.gestionar', body: cuerpo },
  async ({ auth, body, params }) => {
    const id = z.uuid().safeParse(params.id)
    if (!id.success) throw new ApiError(404, 'usuario_inexistente', 'El usuario no existe')
    await cambiarActivoUsuario(db(), auth, id.data, body.activo)
    return Response.json({ ok: true })
  },
)
