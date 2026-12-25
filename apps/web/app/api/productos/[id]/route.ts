import { z } from 'zod'
import { ApiError, apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import {
  detalleProducto,
  editarProducto,
  eliminarProducto,
  productoEdicionSchema,
} from '@/lib/server/panel/producto'

const idDe = (params: Record<string, string | string[] | undefined>) => {
  const id = z.uuid().safeParse(params.id)
  if (!id.success) throw new ApiError(404, 'producto_inexistente', 'El producto no existe')
  return id.data
}

export const GET = apiRoute({ permiso: 'panel.acceso' }, async ({ auth, params }) =>
  Response.json(await detalleProducto(db(), auth.comercioId, idDe(params))),
)

/** General values (name, prices, VAT, stock) and per-sede values of one product. */
export const POST = apiRoute(
  { permiso: 'productos.precio_general', body: productoEdicionSchema },
  async ({ auth, body, params }) => {
    await editarProducto(db(), auth, idDe(params), body)
    return Response.json({ ok: true })
  },
)

/** Deletes a product (soft delete). Admin and dueño only. */
export const DELETE = apiRoute({ permiso: 'productos.eliminar' }, async ({ auth, params }) => {
  await eliminarProducto(db(), auth, idDe(params))
  return Response.json({ ok: true })
})
