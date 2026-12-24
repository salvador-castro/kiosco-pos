import { z } from 'zod'
import { ApiError, apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { cambiarSedesUsuario } from '@/lib/server/panel/usuarios'

const cuerpo = z.object({ sedes: z.array(z.uuid()).max(200) })

export const POST = apiRoute(
  { permiso: 'usuarios.gestionar', body: cuerpo },
  async ({ auth, body, params }) => {
    const id = z.uuid().safeParse(params.id)
    if (!id.success) throw new ApiError(404, 'usuario_inexistente', 'El usuario no existe')
    await cambiarSedesUsuario(db(), auth, id.data, body.sedes)
    return Response.json({ ok: true })
  },
)
