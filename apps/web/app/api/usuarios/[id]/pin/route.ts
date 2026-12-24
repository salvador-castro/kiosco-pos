import { z } from 'zod'
import { ApiError, apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { cambiarPinUsuario } from '@/lib/server/panel/usuarios'

// The length rule depends on the user's role, so it is applied in cambiarPinUsuario.
const cuerpo = z.object({ pin: z.string(), pinConfirmacion: z.string() })

export const POST = apiRoute(
  { permiso: 'usuarios.gestionar', body: cuerpo },
  async ({ auth, body, params }) => {
    const id = z.uuid().safeParse(params.id)
    if (!id.success) throw new ApiError(404, 'usuario_inexistente', 'El usuario no existe')
    await cambiarPinUsuario(db(), auth, id.data, body)
    return Response.json({ ok: true })
  },
)
