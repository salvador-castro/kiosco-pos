import { z } from 'zod'
import { ApiError, apiRoute } from '@/lib/server/api'
import { eliminarCertificado, guardarCertificado } from '@/lib/server/arca/facturacion'
import { AMBIENTES_ARCA } from '@/lib/server/db/schema'
import { claveDeEnv } from '@/lib/server/cifrado'
import { db } from '@/lib/server/db'

const cuerpo = z.object({
  certPem: z.string().min(100).max(20_000),
  keyPem: z.string().min(100).max(20_000),
  ambiente: z.enum(AMBIENTES_ARCA),
})

/** Upload or renew the certificate (.crt) and private key (.key) of a CUIT. */
export const POST = apiRoute({ permiso: 'arca.configurar', body: cuerpo }, async ({ auth, body }) =>
  Response.json(await guardarCertificado(db(), auth, body, claveDeEnv())),
)

/** Delete a stored certificate: `?cuit=&ambiente=`. */
export const DELETE = apiRoute({ permiso: 'arca.configurar' }, async ({ req, auth }) => {
  const q = new URL(req.url).searchParams
  const datos = z
    .object({ cuit: z.string().min(1), ambiente: z.enum(AMBIENTES_ARCA) })
    .safeParse({ cuit: q.get('cuit'), ambiente: q.get('ambiente') })
  if (!datos.success) throw new ApiError(400, 'invalido', 'Falta el CUIT o el ambiente')
  await eliminarCertificado(db(), auth.comercioId, datos.data.cuit, datos.data.ambiente)
  return Response.json({ ok: true })
})
