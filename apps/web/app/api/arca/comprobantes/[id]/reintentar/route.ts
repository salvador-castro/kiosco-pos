import { z } from 'zod'
import { ApiError, apiRoute } from '@/lib/server/api'
import { facturarEnFondo } from '@/lib/server/arca/servicio'
import { db } from '@/lib/server/db'
import { reintentarComprobante } from '@/lib/server/panel/facturacion'

export const POST = apiRoute({ permiso: 'arca.configurar' }, async ({ auth, params }) => {
  const id = z.uuid().safeParse(params.id)
  if (!id.success) throw new ApiError(404, 'comprobante_inexistente', 'El comprobante no existe')
  await reintentarComprobante(db(), auth, id.data)
  facturarEnFondo(auth.comercioId, { forzar: true })
  return Response.json({ ok: true })
})
