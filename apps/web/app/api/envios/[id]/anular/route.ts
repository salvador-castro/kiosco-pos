import { z } from 'zod'
import { db } from '@/lib/server/db'
import { ApiError, apiRoute } from '@/lib/server/api'
import { anularEnvio } from '@/lib/server/panel/stock'

export const POST = apiRoute({ permiso: 'envios.gestionar' }, async ({ auth, params }) => {
  const id = z.uuid().safeParse(params.id)
  if (!id.success) throw new ApiError(404, 'envio_inexistente', 'El envío no existe')
  await anularEnvio(db(), auth, id.data)
  return Response.json({ ok: true })
})
