import { cajaRoute } from '@/lib/server/api'
import { facturarEnFondo } from '@/lib/server/arca/servicio'
import { db } from '@/lib/server/db'
import { procesarPull } from '@/lib/server/sync/pull'

/** What changed for this caja since `cursor` (none: everything). */
export const GET = cajaRoute(async ({ req, caja }) => {
  const cursor = new URL(req.url).searchParams.get('cursor')
  // Retries of pending vouchers (offline sales, ARCA down) ride on the cajas' polling.
  facturarEnFondo(caja.comercioId)
  return Response.json(await procesarPull(db(), caja, cursor), {
    headers: { 'cache-control': 'no-store' },
  })
})
