import { z } from 'zod'
import { db } from '@/lib/server/db'
import { assertMismoOrigen, contexto, cookieSesion, parseBody, publicRoute } from '@/lib/server/api'
import { iniciarSesion } from '@/lib/server/panel/sesion'

const schema = z.object({
  email: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(200),
})

/** Step 1: email + password → pre-MFA session cookie and the next step (enrolar/verificar). */
export const POST = publicRoute(async (req) => {
  assertMismoOrigen(req) // login CSRF
  const body = await parseBody(req, schema)
  const { token, expiraEn, paso } = await iniciarSesion(db(), body, contexto(req))
  return Response.json({ paso }, { headers: { 'set-cookie': cookieSesion(token, expiraEn) } })
})
