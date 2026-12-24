import { apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { listarUsuariosPanel } from '@/lib/server/panel/usuarios'

export const GET = apiRoute({ permiso: 'usuarios.gestionar' }, async ({ auth }) =>
  Response.json({ usuarios: await listarUsuariosPanel(db(), auth.comercioId) }),
)
