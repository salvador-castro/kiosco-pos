import { z } from 'zod'
import { ApiError, apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { cambiarFacturacionSede } from '@/lib/server/panel/facturacion'

const cuerpo = z.object({ activa: z.boolean(), desde: z.iso.datetime({ offset: true }).optional() })

/** Turns invoicing on (from `desde`, default now) or off for a sede. */
export const POST = apiRoute(
  { permiso: 'arca.configurar', body: cuerpo },
  async ({ auth, body, params }) => {
    const id = z.uuid().safeParse(params.id)
    if (!id.success) throw new ApiError(404, 'sede_inexistente', 'La sede no existe')
    await cambiarFacturacionSede(
      db(),
      auth,
      id.data,
      body.activa,
      body.desde ? new Date(body.desde) : undefined,
    )
    return Response.json({ ok: true })
  },
)
