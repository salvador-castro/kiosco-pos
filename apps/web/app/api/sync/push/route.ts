import { cajaRoute, parseBody } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { procesarPush, pushSchema } from '@/lib/server/sync/push'

/** The caja uploads its outbox; comercio, sede and caja come from its device token. */
export const POST = cajaRoute(async ({ req, caja }) => {
  const body = await parseBody(req, pushSchema)
  return Response.json(await procesarPush(db(), caja, body))
})
