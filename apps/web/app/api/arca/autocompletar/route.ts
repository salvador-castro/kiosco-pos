import { z } from 'zod'
import { ApiError, apiRoute } from '@/lib/server/api'
import { autocompletarDatosFiscales, clienteArca } from '@/lib/server/arca/facturacion'
import { claveDeEnv } from '@/lib/server/cifrado'
import { db } from '@/lib/server/db'
import { AMBIENTES_ARCA } from '@/lib/server/db/schema'

/** Fiscal data for a sede from ARCA (admin only): `?cuit=&ambiente=`. */
export const GET = apiRoute({ permiso: 'arca.configurar' }, async ({ req, auth }) => {
  const q = new URL(req.url).searchParams
  const datos = z
    .object({ cuit: z.string().regex(/^\d{11}$/), ambiente: z.enum(AMBIENTES_ARCA) })
    .safeParse({ cuit: q.get('cuit'), ambiente: q.get('ambiente') })
  if (!datos.success) throw new ApiError(400, 'invalido', 'Falta el CUIT o el ambiente')
  return Response.json(
    await autocompletarDatosFiscales(db(), clienteArca, claveDeEnv(), auth, datos.data),
  )
})
