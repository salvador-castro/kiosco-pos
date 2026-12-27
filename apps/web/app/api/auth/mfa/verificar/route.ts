import { z } from 'zod'
import { claveDeEnv } from '@/lib/server/cifrado'
import { db } from '@/lib/server/db'
import {
  contexto,
  cookieSesion,
  dbAuthDeps,
  esClienteCaja,
  parseBody,
  publicRoute,
  resolverSesion,
} from '@/lib/server/api'
import { verificarMfa } from '@/lib/server/panel/sesion'

const schema = z.object({ codigo: z.string().trim().max(12) })

/** Step 2b: 6-digit code → full session (new token: cookie, or body for the desktop app). */
export const POST = publicRoute(async (req) => {
  const sesion = await resolverSesion(req, dbAuthDeps)
  const { codigo } = await parseBody(req, schema)
  const { token, expiraEn, codigosRecuperacion } = await verificarMfa(
    db(),
    sesion,
    codigo,
    claveDeEnv(),
    contexto(req),
  )
  if (esClienteCaja(req)) return Response.json({ ok: true, token, codigosRecuperacion })
  return Response.json(
    { ok: true, codigosRecuperacion },
    { headers: { 'set-cookie': cookieSesion(token, expiraEn) } },
  )
})
