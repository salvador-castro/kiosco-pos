import { envioManualSchema } from '@kiosco/shared'
import { db } from '@/lib/server/db'
import { apiRoute } from '@/lib/server/api'
import { crearEnvioManual, listarEnvios } from '@/lib/server/panel/stock'

export const GET = apiRoute({ permiso: 'envios.gestionar' }, async ({ auth }) =>
  Response.json({ envios: await listarEnvios(db(), auth.comercioId) }),
)

export const POST = apiRoute(
  { permiso: 'envios.gestionar', body: envioManualSchema },
  async ({ auth, body }) =>
    Response.json(await crearEnvioManual(db(), auth, body), { status: 201 }),
)
