import { z } from 'zod'
import { ApiError, apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { desvincularCaja } from '@/lib/server/panel/sedes'

/** Unlinks the PC bound to a caja (revokes its token). Admin and dueño only. */
export const DELETE = apiRoute({ permiso: 'caja.vincular' }, async ({ auth, params }) => {
  const cajaId = z.uuid().safeParse(params.cajaId)
  if (!cajaId.success) throw new ApiError(404, 'caja_inexistente', 'La caja no existe')
  const desvinculada = await desvincularCaja(db(), auth, cajaId.data)
  return Response.json({ ok: true, desvinculada })
})
