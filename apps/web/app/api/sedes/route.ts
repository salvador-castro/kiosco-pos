import { sedeSchema } from '@kiosco/shared'
import { db } from '@/lib/server/db'
import { apiRoute } from '@/lib/server/api'
import { crearSede, listarSedes } from '@/lib/server/panel/sedes'

export const GET = apiRoute({ permiso: 'panel.acceso' }, async ({ auth }) =>
  Response.json({ sedes: await listarSedes(db(), auth.comercioId) }),
)

export const POST = apiRoute(
  { permiso: 'sedes.gestionar', body: sedeSchema },
  async ({ auth, body }) => Response.json(await crearSede(db(), auth, body), { status: 201 }),
)
