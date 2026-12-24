import { z } from 'zod'
import { ApiError, apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { eliminarTaxonomia, renombrarTaxonomia } from '@/lib/server/panel/taxonomia'

const nombre = z.object({ nombre: z.string().trim().min(1, 'Ingresá el nombre').max(120) })

export const PATCH = apiRoute(
  { permiso: 'productos.precio_general', body: nombre },
  async ({ auth, body, params }) => {
    const id = z.uuid().safeParse(params.id)
    if (!id.success) throw new ApiError(404, 'inexistente', 'No existe')
    await renombrarTaxonomia(db(), 'proveedor', auth, id.data, body.nombre)
    return Response.json({ ok: true })
  },
)

export const DELETE = apiRoute(
  { permiso: 'productos.precio_general' },
  async ({ auth, params }) => {
    const id = z.uuid().safeParse(params.id)
    if (!id.success) throw new ApiError(404, 'inexistente', 'No existe')
    await eliminarTaxonomia(db(), 'proveedor', auth, id.data)
    return Response.json({ ok: true })
  },
)
