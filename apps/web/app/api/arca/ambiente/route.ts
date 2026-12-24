import { z } from 'zod'
import { apiRoute } from '@/lib/server/api'
import { AMBIENTES_ARCA } from '@/lib/server/db/schema'
import { db } from '@/lib/server/db'
import { cambiarAmbiente } from '@/lib/server/panel/facturacion'

const cuerpo = z.object({ ambiente: z.enum(AMBIENTES_ARCA) })

/** Homologación (tests) ↔ producción (real invoices). */
export const POST = apiRoute(
  { permiso: 'arca.configurar', body: cuerpo },
  async ({ auth, body }) => {
    await cambiarAmbiente(db(), auth, body.ambiente)
    return Response.json({ ok: true })
  },
)
