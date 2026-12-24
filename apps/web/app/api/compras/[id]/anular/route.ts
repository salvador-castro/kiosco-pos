import { z } from 'zod'
import { db } from '@/lib/server/db'
import { ApiError, apiRoute } from '@/lib/server/api'
import { anularCompra } from '@/lib/server/panel/stock'

export const POST = apiRoute({ permiso: 'compras.gestionar' }, async ({ auth, params }) => {
  const id = z.uuid().safeParse(params.id)
  if (!id.success) throw new ApiError(404, 'compra_inexistente', 'La compra no existe')
  await anularCompra(db(), auth, id.data)
  return Response.json({ ok: true })
})
