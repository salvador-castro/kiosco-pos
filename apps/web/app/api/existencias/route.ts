import { ApiError, apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { existencias, filtroExistenciasSchema } from '@/lib/server/panel/existencias'

/** Stock of every sede: `?busqueda=&proveedorId=&faltantes=1`. */
export const GET = apiRoute({ permiso: 'panel.acceso' }, async ({ req, auth }) => {
  const q = new URL(req.url).searchParams
  const f = filtroExistenciasSchema.safeParse({
    busqueda: q.get('busqueda') ?? '',
    proveedorId: q.get('proveedorId') || undefined,
    soloFaltantes: q.get('faltantes') === '1',
  })
  if (!f.success) throw new ApiError(400, 'invalido', 'Filtro inválido')
  return Response.json(await existencias(db(), auth.comercioId, f.data), {
    headers: { 'cache-control': 'no-store' },
  })
})
