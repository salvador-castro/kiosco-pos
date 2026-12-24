import { db } from '@/lib/server/db'
import { apiRoute } from '@/lib/server/api'
import { listarProductosPanel } from '@/lib/server/panel/productos'

export const GET = apiRoute({ permiso: 'panel.acceso' }, async ({ req, auth }) => {
  const busqueda = new URL(req.url).searchParams.get('busqueda') ?? ''
  return Response.json({
    productos: await listarProductosPanel(db(), auth.comercioId, busqueda.slice(0, 100)),
  })
})
