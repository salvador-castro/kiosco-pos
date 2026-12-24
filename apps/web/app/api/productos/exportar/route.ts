import { csvProductos } from '@kiosco/shared'
import { apiRoute } from '@/lib/server/api'
import { db } from '@/lib/server/db'
import { exportarProductos } from '@/lib/server/panel/productos'

/** The catalog as CSV (the import's columns), to open in Excel. */
export const GET = apiRoute({ permiso: 'panel.acceso' }, async ({ auth }) => {
  const csv = csvProductos(await exportarProductos(db(), auth.comercioId))
  const hoy = new Date().toISOString().slice(0, 10)
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="productos-${hoy}.csv"`,
      'cache-control': 'no-store',
    },
  })
})
