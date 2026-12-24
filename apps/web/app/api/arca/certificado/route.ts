import { z } from 'zod'
import { apiRoute } from '@/lib/server/api'
import { guardarCertificado } from '@/lib/server/arca/facturacion'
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
