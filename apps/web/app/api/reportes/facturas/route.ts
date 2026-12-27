import { ApiError, apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { facturasEmitidas, filtroFacturasSchema } from '@/lib/server/panel/reportes'

/**
 * Authorized vouchers for the accountant: `?desde=yyyy-mm-dd&hasta=yyyy-mm-dd`
 * (by the voucher's ARCA date). Returns the rows; the panel builds the CSV.
 */
export const GET = apiRoute({ permiso: 'reportes.ver' }, async ({ req, auth }) => {
  const q = new URL(req.url).searchParams
  const f = filtroFacturasSchema.safeParse({ desde: q.get('desde'), hasta: q.get('hasta') })
  if (!f.success) throw new ApiError(400, 'invalido', 'Elegí las fechas')
  return Response.json(
    { facturas: await facturasEmitidas(db(), auth.comercioId, f.data) },
    { headers: { 'cache-control': 'no-store' } },
  )
})
