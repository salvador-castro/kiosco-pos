import { cajaSchema } from '@kiosco/shared'
import { z } from 'zod'
import { ApiError, apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { editarCaja, eliminarCaja } from '@/lib/server/panel/sedes'

export const PATCH = apiRoute(
  { permiso: 'sedes.gestionar', body: cajaSchema },
  async ({ auth, body, params }) => {
    const cajaId = z.uuid().safeParse(params.cajaId)
    if (!cajaId.success) throw new ApiError(404, 'caja_inexistente', 'La caja no existe')
    return Response.json(await editarCaja(db(), auth, cajaId.data, body))
  },
)

export const DELETE = apiRoute({ permiso: 'sedes.gestionar' }, async ({ auth, params }) => {
  const cajaId = z.uuid().safeParse(params.cajaId)
  if (!cajaId.success) throw new ApiError(404, 'caja_inexistente', 'La caja no existe')
  await eliminarCaja(db(), auth, cajaId.data)
  return Response.json({ ok: true })
})
