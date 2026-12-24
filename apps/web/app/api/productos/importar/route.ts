import { z } from 'zod'
import { db } from '@/lib/server/db'
import { apiRoute } from '@/lib/server/api'
import { importarProductos } from '@/lib/server/panel/productos'

const schema = z.object({
  csv: z.string().max(5_000_000, 'El archivo es demasiado grande (máximo 5 MB)'),
  sedeId: z.uuid().nullable(),
  confirmar: z.boolean(),
})

/** Preview (`confirmar: false`) or import of a product CSV. */
export const POST = apiRoute(
  { permiso: 'productos.precio_general', body: schema },
  async ({ auth, body }) => Response.json(await importarProductos(db(), auth, body)),
)
