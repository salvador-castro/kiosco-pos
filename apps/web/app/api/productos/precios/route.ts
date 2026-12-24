import { apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { actualizacionPreciosSchema, actualizarPrecios } from '@/lib/server/panel/precios'

/** Bulk price (or cost) update by percentage: preview, or apply with `confirmar`. */
export const POST = apiRoute(
  { permiso: 'precios.actualizacion_masiva', body: actualizacionPreciosSchema },
  async ({ auth, body }) => Response.json(await actualizarPrecios(db(), auth, body)),
)
