import { compraSchema } from '@kiosco/shared'
import { db } from '@/lib/server/db'
import { apiRoute } from '@/lib/server/api'
import { listarCompras, registrarCompra } from '@/lib/server/panel/stock'

export const GET = apiRoute({ permiso: 'compras.gestionar' }, async ({ auth }) =>
  Response.json({ compras: await listarCompras(db(), auth.comercioId) }),
)

export const POST = apiRoute(
  { permiso: 'compras.gestionar', body: compraSchema },
  async ({ auth, body }) => Response.json(await registrarCompra(db(), auth, body), { status: 201 }),
)
