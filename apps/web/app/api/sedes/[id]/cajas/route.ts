import { cajaSchema } from '@kiosco/shared'
import { z } from 'zod'
import { db } from '@/lib/server/db'
import { ApiError, apiRoute } from '@/lib/server/api'
import { crearCaja } from '@/lib/server/panel/sedes'

export const POST = apiRoute(
  { permiso: 'sedes.gestionar', body: cajaSchema },
  async ({ auth, body, params }) => {
    const sedeId = z.uuid().safeParse(params.id)
    if (!sedeId.success) throw new ApiError(404, 'sede_inexistente', 'La sede no existe')
    return Response.json(await crearCaja(db(), auth, sedeId.data, body), { status: 201 })
  },
)
