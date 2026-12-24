import { db } from '@/lib/server/db'
import { apiRoute } from '@/lib/server/api'
import { crearProducto, productoNuevoSchema } from '@/lib/server/panel/producto'
import {
  contarProductosPanel,
  listarProductosPanel,
  PRODUCTOS_POR_PAGINA,
} from '@/lib/server/panel/productos'

export const GET = apiRoute({ permiso: 'panel.acceso' }, async ({ req, auth }) => {
  const q = new URL(req.url).searchParams
  const busqueda = (q.get('busqueda') ?? '').slice(0, 100)
  const pendientes = q.get('pendientes') === '1'
  const pagina = Math.max(0, Number(q.get('pagina')) || 0)
  const [productos, total] = await Promise.all([
    listarProductosPanel(db(), auth.comercioId, busqueda, {
      pendientes,
      pagina,
      porPagina: PRODUCTOS_POR_PAGINA,
    }),
    contarProductosPanel(db(), auth.comercioId, busqueda, { pendientes }),
  ])
  return Response.json({ productos, total, pagina, porPagina: PRODUCTOS_POR_PAGINA })
})

export const POST = apiRoute(
  { permiso: 'productos.precio_general', body: productoNuevoSchema },
  async ({ auth, body }) => Response.json(await crearProducto(db(), auth, body), { status: 201 }),
)
