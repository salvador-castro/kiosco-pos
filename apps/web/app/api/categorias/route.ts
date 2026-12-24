import { apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { listarCategorias } from '@/lib/server/panel/precios'

export const GET = apiRoute({ permiso: 'panel.acceso' }, async ({ auth }) =>
  Response.json({ categorias: await listarCategorias(db(), auth.comercioId) }),
)
