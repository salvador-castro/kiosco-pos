import { db } from '@/lib/server/db'
import { apiRoute } from '@/lib/server/api'
import { listarProductosPanel } from '@/lib/server/panel/productos'

export const GET = apiRoute({ permiso: 'panel.acceso' }, async ({ req, auth }) => {
  const q = new URL(req.url).searchParams
  const busqueda = q.get('busqueda') ?? ''
  return Response.json({
    productos: await listarProductosPanel(db(), auth.comercioId, busqueda.slice(0, 100), {
      pendientes: q.get('pendientes') === '1',
    }),
  })
})
