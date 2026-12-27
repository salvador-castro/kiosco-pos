import { apiRoute, contexto } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { contarCodigosRecuperacion, regenerarCodigosRecuperacion } from '@/lib/server/panel/sesion'

/** How many single-use MFA recovery codes are still unused for the signed-in user. */
export const GET = apiRoute({}, async ({ auth }) =>
  Response.json(
    { restantes: await contarCodigosRecuperacion(db(), auth.perfilId) },
    { headers: { 'cache-control': 'no-store' } },
  ),
)

/** Regenerate the recovery codes (returned once); the previous ones stop working. */
export const POST = apiRoute({}, async ({ req, auth }) =>
  Response.json({
    codigos: await regenerarCodigosRecuperacion(
      db(),
      { perfilId: auth.perfilId, comercioId: auth.comercioId },
      contexto(req),
    ),
  }),
)
