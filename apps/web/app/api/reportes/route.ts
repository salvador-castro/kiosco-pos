import { can } from '@kiosco/shared'
import { ApiError, apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { filtroReporteSchema, reporteVentas } from '@/lib/server/panel/reportes'

/**
 * Sales report: `?desde=yyyy-mm-dd&hasta=yyyy-mm-dd[&sedeId=][&perfilId=][&agrupacion=]`
 * (Argentina days). `agrupacion` is hora | dia (default) | mes | anio.
 */
export const GET = apiRoute({ permiso: 'reportes.ver' }, async ({ req, auth }) => {
  const q = new URL(req.url).searchParams
  const f = filtroReporteSchema.safeParse({
    desde: q.get('desde'),
    hasta: q.get('hasta'),
    sedeId: q.get('sedeId') || undefined,
    perfilId: q.get('perfilId') || undefined,
    agrupacion: q.get('agrupacion') || undefined,
  })
  if (!f.success) throw new ApiError(400, 'invalido', 'Elegí las fechas del reporte')
  return Response.json(
    await reporteVentas(db(), auth.comercioId, f.data, {
      verCostos: can({ rol: auth.rol }, 'reportes.ver_costos'),
    }),
    { headers: { 'cache-control': 'no-store' } },
  )
})
