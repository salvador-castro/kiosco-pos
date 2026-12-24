import { datosFiscalesSchema } from '@kiosco/shared'
import { z } from 'zod'
import { ApiError, apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { editarDatosFiscales } from '@/lib/server/panel/sedes'

export const PATCH = apiRoute(
  { permiso: 'arca.configurar', body: datosFiscalesSchema },
  async ({ auth, body, params }) => {
    const id = z.uuid().safeParse(params.id)
    if (!id.success) throw new ApiError(404, 'sede_inexistente', 'La sede no existe')
    return Response.json(await editarDatosFiscales(db(), auth, id.data, body))
  },
)
