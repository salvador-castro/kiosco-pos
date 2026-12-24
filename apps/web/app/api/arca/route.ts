import { apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { estadoFacturacion } from '@/lib/server/panel/facturacion'

/** Panel → Facturación: environment, certificates, sedes and vouchers needing attention. */
export const GET = apiRoute({ permiso: 'panel.acceso' }, async ({ auth }) =>
  Response.json(await estadoFacturacion(db(), auth.comercioId)),
)
