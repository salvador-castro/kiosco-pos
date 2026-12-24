import { z } from 'zod'
import { db } from '@/lib/server/db'
import { apiRoute } from '@/lib/server/api'
import { ajustarStock } from '@/lib/server/panel/stock'

const ajusteSchema = z.object({
  productoId: z.uuid(),
  sedeId: z.uuid(),
  /** Thousandths; the new absolute stock for that product in that sede. */
  cantidadNueva: z.number().int().min(0).max(1_000_000_000),
  motivo: z.string().trim().min(1, 'Ingresá el motivo del ajuste').max(200),
})

export const POST = apiRoute(
  { permiso: 'stock.gestionar', body: ajusteSchema },
  async ({ auth, body }) => Response.json(await ajustarStock(db(), auth, body)),
)
