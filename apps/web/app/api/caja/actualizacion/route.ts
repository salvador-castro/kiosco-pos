import { cajaRoute } from '@/lib/server/api'
import { actualizaciones, respuestaActualizacion } from '@/lib/server/actualizaciones'

/** Public origin as the caja sees it (nginx forwards host and scheme). */
function origen(req: Request): string {
  const url = new URL(req.url)
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? url.host
  const proto = req.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '')
  return `${proto}://${host}`
}

/** Tauri updater endpoint: `?target=windows&arch=x86_64&version=0.7.0`. */
export const GET = cajaRoute(async ({ req }) => {
  const q = new URL(req.url).searchParams
  return respuestaActualizacion(actualizaciones(), origen(req), {
    target: q.get('target') ?? '',
    arch: q.get('arch') ?? '',
    version: q.get('version') ?? '',
  })
})
