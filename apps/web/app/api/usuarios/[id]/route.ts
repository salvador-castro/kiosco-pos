import { usuarioEdicionPanelSchema } from '@kiosco/shared'
import { z } from 'zod'
import { ApiError, apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { editarUsuarioPanel, eliminarUsuarioPanel } from '@/lib/server/panel/usuarios'

export const PATCH = apiRoute(
  { permiso: 'usuarios.gestionar', body: usuarioEdicionPanelSchema },
  async ({ auth, body, params }) => {
    const id = z.uuid().safeParse(params.id)
    if (!id.success) throw new ApiError(404, 'usuario_inexistente', 'El usuario no existe')
    await editarUsuarioPanel(db(), auth, id.data, body)
    return Response.json({ ok: true })
  },
)

export const DELETE = apiRoute({ permiso: 'usuarios.gestionar' }, async ({ auth, params }) => {
  const id = z.uuid().safeParse(params.id)
  if (!id.success) throw new ApiError(404, 'usuario_inexistente', 'El usuario no existe')
  await eliminarUsuarioPanel(db(), auth, id.data)
  return Response.json({ ok: true })
})
