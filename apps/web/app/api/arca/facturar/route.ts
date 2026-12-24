import { z } from 'zod'
import { ApiError, cajaRoute } from '@/lib/server/api'
import { clienteArca } from '@/lib/server/arca/facturacion'
import { comprobanteParaCaja, facturarVenta } from '@/lib/server/arca/caja'
import { facturarEnFondo } from '@/lib/server/arca/servicio'
import { claveDeEnv } from '@/lib/server/cifrado'
import { db } from '@/lib/server/db'

const cuerpo = z.object({ ventaId: z.uuid() })

/**
 * The caja asks for the invoice of a sale it just pushed, to print it. 200 with the
 * voucher (any state) or `{ comprobante: null }` when the sede doesn't invoice.
 */
export const POST = cajaRoute(async ({ req, caja }) => {
  const b = cuerpo.safeParse(await req.json().catch(() => null))
  if (!b.success) throw new ApiError(400, 'invalido', 'Falta la venta')
  const c = await facturarVenta(db(), clienteArca, claveDeEnv(), caja, b.data.ventaId)
  // Anything else due (older offline sales) goes on in the background.
  facturarEnFondo(caja.comercioId)
  return Response.json({ comprobante: c ? comprobanteParaCaja(c) : null })
})
