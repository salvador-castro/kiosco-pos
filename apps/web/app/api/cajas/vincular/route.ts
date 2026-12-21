import { z } from 'zod'
import { db } from '@/lib/server/db'
import { apiRoute, contexto } from '@/lib/server/api'
import { vincularCaja } from '@/lib/server/panel/vincular'

const schema = z.object({
  cajaId: z.uuid(),
  reemplazar: z.boolean().default(false),
  nombreEquipo: z.string().trim().max(100).nullable().default(null),
  versionApp: z.string().trim().max(20).nullable().default(null),
})

/** "Vincular esta PC": device token + initial download (admin or dueño with MFA). */
export const POST = apiRoute(
  { permiso: 'caja.vincular', body: schema },
  async ({ req, auth, body }) => {
    const r = await vincularCaja(db(), auth, body, contexto(req))
    return Response.json(r, { status: 201, headers: { 'cache-control': 'no-store' } })
  },
)
