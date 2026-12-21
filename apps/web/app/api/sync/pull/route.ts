import { cajaRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { procesarPull } from '@/lib/server/sync/pull'

/** What changed for this caja since `cursor` (none: everything). */
export const GET = cajaRoute(async ({ req, caja }) => {
  const cursor = new URL(req.url).searchParams.get('cursor')
  return Response.json(await procesarPull(db(), caja, cursor), {
    headers: { 'cache-control': 'no-store' },
  })
})
