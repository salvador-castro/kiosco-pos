import { cajaRoute } from '@/lib/server/api'

/** The caja of this device token (the desktop app checks its link with it). */
export const GET = cajaRoute(async ({ caja }) =>
  Response.json({ cajaId: caja.cajaId, sedeId: caja.sedeId, comercioId: caja.comercioId }),
)
