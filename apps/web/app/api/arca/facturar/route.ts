import { z } from 'zod'
import { ApiError, cajaRoute } from '@/lib/server/api'
import { clienteArca } from '@/lib/server/arca/facturacion'
import { comprobanteParaCaja, facturarVenta } from '@/lib/server/arca/caja'
import { facturarEnFondo } from '@/lib/server/arca/servicio'
import { claveDeEnv } from '@/lib/server/cifrado'
import { db } from '@/lib/server/db'

const cuerpo = z.object({ ventaId: z.uuid() })

/**
 * The caja asks for the vouchers of a sale it just pushed (or cancelled), to print them:
 * `{ comprobantes: [...] }` in the pull's format, any state; empty when not invoiced.
 */
export const POST = cajaRoute(async ({ req, caja }) => {
  const b = cuerpo.safeParse(await req.json().catch(() => null))
  if (!b.success) throw new ApiError(400, 'invalido', 'Falta la venta')
  const cs = await facturarVenta(db(), clienteArca, claveDeEnv(), caja, b.data.ventaId)
  // Anything else due (older offline sales) goes on in the background.
  facturarEnFondo(caja.comercioId)
  return Response.json({ comprobantes: cs.map(comprobanteParaCaja) })
})
