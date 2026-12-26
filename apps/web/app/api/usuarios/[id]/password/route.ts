import { usuarioPasswordSchema } from '@kiosco/shared'
import { z } from 'zod'
import { ApiError, apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { cambiarPasswordUsuario } from '@/lib/server/panel/usuarios'

export const POST = apiRoute(
  { permiso: 'usuarios.gestionar', body: usuarioPasswordSchema },
  async ({ auth, body, params }) => {
    const id = z.uuid().safeParse(params.id)
    if (!id.success) throw new ApiError(404, 'usuario_inexistente', 'El usuario no existe')
    await cambiarPasswordUsuario(db(), auth, id.data, body)
    return Response.json({ ok: true })
  },
)
