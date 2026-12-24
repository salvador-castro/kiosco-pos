import { db } from '@/lib/server/db'
import { apiRoute } from '@/lib/server/api'
import { listarProveedores } from '@/lib/server/panel/productos'

export const GET = apiRoute({ permiso: 'panel.acceso' }, async ({ auth }) =>
  Response.json({ proveedores: await listarProveedores(db(), auth.comercioId) }),
)
