import QRCode from 'qrcode'
import { claveDeEnv } from '@/lib/server/cifrado'
import { db } from '@/lib/server/db'
import { contexto, dbAuthDeps, publicRoute, resolverSesion } from '@/lib/server/api'
import { enrolarMfa } from '@/lib/server/panel/sesion'

/** Step 2a (first login): new TOTP secret as a QR for the authenticator app. */
export const POST = publicRoute(async (req) => {
  const sesion = await resolverSesion(req, dbAuthDeps)
  const { secreto, uri } = await enrolarMfa(db(), sesion, claveDeEnv(), contexto(req))
  const qr = await QRCode.toDataURL(uri, { margin: 1, width: 240 })
  return Response.json({ secreto, qr }, { headers: { 'cache-control': 'no-store' } })
})
