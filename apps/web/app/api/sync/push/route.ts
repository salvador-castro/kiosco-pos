import { cajaRoute, parseBody } from '@/lib/server/api'
import { facturarEnFondo } from '@/lib/server/arca/servicio'
import { db } from '@/lib/server/db'
import { procesarPush, pushSchema } from '@/lib/server/sync/push'

/** The caja uploads its outbox; comercio, sede and caja come from its device token. */
export const POST = cajaRoute(async ({ req, caja }) => {
  const body = await parseBody(req, pushSchema)
  const r = await procesarPush(db(), caja, body)
  // New sales (or cancellations) may need an invoice or a credit note.
  if (r.aceptados.length) facturarEnFondo(caja.comercioId, { forzar: true })
  return Response.json(r)
})
