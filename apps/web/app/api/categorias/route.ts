import { z } from 'zod'
import { apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { listarCategorias } from '@/lib/server/panel/precios'
import { crearTaxonomia } from '@/lib/server/panel/taxonomia'

const nombre = z.object({ nombre: z.string().trim().min(1, 'Ingresá el nombre').max(60) })

export const GET = apiRoute({ permiso: 'panel.acceso' }, async ({ auth }) =>
  Response.json({ categorias: await listarCategorias(db(), auth.comercioId) }),
)

export const POST = apiRoute(
  { permiso: 'productos.precio_general', body: nombre },
  async ({ auth, body }) =>
    Response.json(await crearTaxonomia(db(), 'categoria', auth, body.nombre), { status: 201 }),
)
