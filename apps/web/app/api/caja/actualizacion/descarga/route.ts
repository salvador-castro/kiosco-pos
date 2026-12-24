import { ApiError, cajaRoute } from '@/lib/server/api'
import { actualizaciones } from '@/lib/server/actualizaciones'

/** Installer of the latest release, streamed from GitHub (private repo). */
export const GET = cajaRoute(async ({ req }) => {
  const asset = Number(new URL(req.url).searchParams.get('asset'))
  const r = Number.isSafeInteger(asset) ? await actualizaciones().descargar(asset) : null
  if (!r?.body) throw new ApiError(404, 'sin_actualizacion', 'Esa actualización ya no está')
  const headers = new Headers({ 'content-type': 'application/octet-stream' })
  const largo = r.headers.get('content-length')
  if (largo) headers.set('content-length', largo)
  return new Response(r.body, { headers })
})
