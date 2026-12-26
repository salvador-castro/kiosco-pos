import { usuarioAltaPanelSchema } from '@kiosco/shared'
import { apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { crearUsuarioPanel, listarUsuariosPanel } from '@/lib/server/panel/usuarios'

export const GET = apiRoute({ permiso: 'usuarios.gestionar' }, async ({ auth }) =>
  Response.json({ usuarios: await listarUsuariosPanel(db(), auth.comercioId) }),
)

export const POST = apiRoute(
  { permiso: 'usuarios.gestionar', body: usuarioAltaPanelSchema },
  async ({ auth, body }) =>
    Response.json(await crearUsuarioPanel(db(), auth, body), { status: 201 }),
)
