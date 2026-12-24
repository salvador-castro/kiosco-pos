import { cajaRoute } from '@/lib/server/api'
import { facturarEnFondo } from '@/lib/server/arca/servicio'
import { db } from '@/lib/server/db'
import { estadoColaDeQuery, guardarEstadoCola } from '@/lib/server/panel/vincular'
import { procesarPull } from '@/lib/server/sync/pull'

/** What changed for this caja since `cursor` (none: everything). */
export const GET = cajaRoute(async ({ req, caja }) => {
  const q = new URL(req.url).searchParams
  const cursor = q.get('cursor')
  // The panel shows what the caja couldn't upload or apply (sent with the first page).
  const estado = estadoColaDeQuery(q)
  if (estado) await guardarEstadoCola(db(), caja, estado)
  // Retries of pending vouchers (offline sales, ARCA down) ride on the cajas' polling.
  facturarEnFondo(caja.comercioId)
  return Response.json(await procesarPull(db(), caja, cursor), {
    headers: { 'cache-control': 'no-store' },
  })
})
