'use client'

import {
  escribirCsv,
  formatCantidad,
  formatARS,
  formatPesosInput,
  MEDIO_PAGO_LABEL,
  type MedioPago,
} from '@kiosco/shared'
import { useCallback, useEffect, useState } from 'react'
import { Encabezado, useMe } from '@/components/panel/encabezado'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, mensajeDeError } from '@/lib/cliente'

interface Reporte {
  desde: string
  hasta: string
  resumen: {
    ventas: number
    total: number
    descuentos: number
    ticketPromedio: number
    anuladas: number
    totalAnuladas: number
  }
  porDia: { dia: string; ventas: number; total: number }[]
  porSede: { id: string; nombre: string; ventas: number; total: number }[]
  porMedio: { medio: MedioPago; ventas: number; total: number }[]
  productos: {
    productoId: string | null
    descripcion: string
    unidad: 'unidad' | 'kg'
    cantidad: number
    total: number
    costo: number | null
  }[]
}

/** yyyy-mm-dd of a date in Argentina. */
const diaAr = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(d)
const diaCorto = (dia: string) => {
  const [, m, d] = dia.split('-')
  return `${d}/${m}`
}
const pct = (parte: number, total: number) =>
  total ? `${Math.round((parte / total) * 100)}%` : '—'

function Barra({ valor, maximo }: { valor: number; maximo: number }) {
  return (
    <div className="h-2 w-full rounded bg-muted">
      <div
        className="h-2 rounded bg-primary"
        style={{ width: `${maximo ? Math.max((valor / maximo) * 100, 1) : 0}%` }}
      />
    </div>
  )
}

/** The report as one CSV (a section per table), downloaded by the browser. */
function descargarCsv(r: Reporte) {
  const $ = formatPesosInput
  const filas: string[][] = [
    [`Ventas del ${r.desde} al ${r.hasta}`],
    ['Vendido', $(r.resumen.total)],
    ['Ventas', String(r.resumen.ventas)],
    ['Ticket promedio', $(r.resumen.ticketPromedio)],
    ['Descuentos', $(r.resumen.descuentos)],
    ['Anuladas', String(r.resumen.anuladas), $(r.resumen.totalAnuladas)],
    [],
    ['Día', 'Ventas', 'Total'],
    ...r.porDia.map((d) => [d.dia, String(d.ventas), $(d.total)]),
    [],
    ['Medio de pago', 'Ventas', 'Total'],
    ...r.porMedio.map((m) => [MEDIO_PAGO_LABEL[m.medio], String(m.ventas), $(m.total)]),
    [],
    ['Sede', 'Ventas', 'Total'],
    ...r.porSede.map((s) => [s.nombre, String(s.ventas), $(s.total)]),
    [],
    [
      'Producto',
      'Cantidad',
      'Vendido',
      ...(r.productos.some((p) => p.costo !== null) ? ['Costo estimado'] : []),
    ],
    ...r.productos.map((p) => [
      p.descripcion,
      formatCantidad(p.cantidad, p.unidad).replace(/\s*kg$/, ''),
      $(p.total),
      ...(p.costo !== null ? [$(p.costo)] : []),
    ]),
  ]
  const url = URL.createObjectURL(
    new Blob([escribirCsv(filas)], { type: 'text/csv;charset=utf-8' }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = `ventas-${r.desde}-a-${r.hasta}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

export default function ReportesPage() {
  const { me, error } = useMe()
  // Dates are set after mount (no clock during prerender): this month so far.
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [sedeId, setSedeId] = useState('')
  const [sedes, setSedes] = useState<{ id: string; nombre: string }[]>([])
  const [reporte, setReporte] = useState<Reporte | null>(null)
  const [errorCarga, setErrorCarga] = useState<string | null>(null)
  const [cargando, setCargando] = useState(false)

  const cargar = useCallback(async (d: string, h: string, s: string) => {
    setCargando(true)
    try {
      const q = new URLSearchParams({ desde: d, hasta: h, ...(s ? { sedeId: s } : {}) })
      setReporte(await api<Reporte>(`/api/reportes?${q}`))
      setErrorCarga(null)
    } catch (e) {
      setErrorCarga(mensajeDeError(e))
    } finally {
      setCargando(false)
    }
  }, [])

  useEffect(() => {
    if (!me) return
    void api<{ sedes: { id: string; nombre: string }[] }>('/api/sedes').then(
      (r) => setSedes(r.sedes),
      () => undefined,
    )
    const hoy = diaAr(new Date())
    const inicio = `${hoy.slice(0, 8)}01`
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial range and fetch
    setDesde(inicio)
    setHasta(hoy)
    void cargar(inicio, hoy, '')
    // Only on load; later changes apply with "Ver".
  }, [me, cargar])

  if (error) return <p className="p-6 text-destructive">{error}</p>
  if (!me) return <p className="p-6 text-muted-foreground">Cargando…</p>

  const rango = (dias: number) => {
    const h = new Date()
    const d = new Date(h.getTime() - (dias - 1) * 86_400_000)
    setDesde(diaAr(d))
    setHasta(diaAr(h))
    void cargar(diaAr(d), diaAr(h), sedeId)
  }

  const r = reporte
  const maxDia = Math.max(0, ...(r?.porDia.map((d) => d.total) ?? []))
  const conCosto = r?.productos.some((p) => p.costo !== null) ?? false

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 p-6">
      <Encabezado me={me} />
      <Card>
        <CardHeader>
          <CardTitle>Reportes de ventas</CardTitle>
          <CardDescription>
            Ventas sincronizadas de todas las cajas (las que se hicieron sin internet aparecen
            cuando suben). Días de Argentina.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              void cargar(desde, hasta, sedeId)
            }}
          >
            <div className="flex flex-col gap-1">
              <Label htmlFor="desde">Desde</Label>
              <Input
                id="desde"
                type="date"
                value={desde}
                onChange={(e) => setDesde(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="hasta">Hasta</Label>
              <Input
                id="hasta"
                type="date"
                value={hasta}
                onChange={(e) => setHasta(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="sede">Sede</Label>
              <select
                id="sede"
                className="h-9 rounded-md border bg-transparent px-2 text-sm"
                value={sedeId}
                onChange={(e) => setSedeId(e.target.value)}
              >
                <option value="">Todas</option>
                {sedes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nombre}
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit" disabled={cargando}>
              {cargando ? 'Cargando…' : 'Ver'}
            </Button>
            <div className="flex gap-1">
              <Button type="button" variant="ghost" size="sm" onClick={() => rango(1)}>
                Hoy
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => rango(7)}>
                7 días
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => rango(30)}>
                30 días
              </Button>
            </div>
            {reporte && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => descargarCsv(reporte)}
              >
                Descargar CSV
              </Button>
            )}
          </form>
          {errorCarga && <p className="mt-3 text-sm text-destructive">{errorCarga}</p>}
        </CardContent>
      </Card>

      {r && (
        <>
          <div className="grid gap-4 sm:grid-cols-4">
            {[
              ['Vendido', formatARS(r.resumen.total)],
              ['Ventas', String(r.resumen.ventas)],
              ['Ticket promedio', formatARS(r.resumen.ticketPromedio)],
              ['Descuentos', formatARS(r.resumen.descuentos)],
            ].map(([t, v]) => (
              <Card key={t}>
                <CardHeader>
                  <CardDescription>{t}</CardDescription>
                  <CardTitle className="text-2xl tabular-nums">{v}</CardTitle>
                </CardHeader>
              </Card>
            ))}
          </div>
          {r.resumen.anuladas > 0 && (
            <p className="text-sm text-muted-foreground">
              Anuladas: {r.resumen.anuladas} ({formatARS(r.resumen.totalAnuladas)}), no se cuentan
              arriba.
            </p>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Por medio de pago</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-sm">
                {r.porMedio.length === 0 && <p className="text-muted-foreground">Sin ventas.</p>}
                {r.porMedio.map((m) => (
                  <div key={m.medio} className="flex items-center gap-3">
                    <span className="w-28">{MEDIO_PAGO_LABEL[m.medio]}</span>
                    <Barra valor={m.total} maximo={r.resumen.total} />
                    <span className="w-28 text-right tabular-nums">{formatARS(m.total)}</span>
                    <span className="w-10 text-right text-muted-foreground">
                      {pct(m.total, r.resumen.total)}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Por sede</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-sm">
                {r.porSede.length === 0 && <p className="text-muted-foreground">Sin ventas.</p>}
                {r.porSede.map((s) => (
                  <div key={s.id} className="flex items-center gap-3">
                    <span className="w-28">{s.nombre}</span>
                    <Barra valor={s.total} maximo={r.resumen.total} />
                    <span className="w-28 text-right tabular-nums">{formatARS(s.total)}</span>
                    <span className="w-16 text-right text-muted-foreground">{s.ventas} vtas.</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Por día</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1.5 text-sm">
              {r.porDia.length === 0 && <p className="text-muted-foreground">Sin ventas.</p>}
              {r.porDia.map((d) => (
                <div key={d.dia} className="flex items-center gap-3">
                  <span className="w-14 tabular-nums">{diaCorto(d.dia)}</span>
                  <Barra valor={d.total} maximo={maxDia} />
                  <span className="w-28 text-right tabular-nums">{formatARS(d.total)}</span>
                  <span className="w-16 text-right text-muted-foreground">{d.ventas} vtas.</span>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Productos más vendidos</CardTitle>
              <CardDescription>
                Importe de cada producto antes de los descuentos sobre el total de la venta.
                {conCosto &&
                  ' El margen es estimado: usa el costo actual del producto, no el del día de la venta.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {r.productos.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sin ventas.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-left text-muted-foreground">
                    <tr>
                      <th className="py-1 font-normal">Producto</th>
                      <th className="py-1 text-right font-normal">Cantidad</th>
                      <th className="py-1 text-right font-normal">Vendido</th>
                      {conCosto && <th className="py-1 text-right font-normal">Margen est.</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {r.productos.map((p, i) => (
                      <tr key={p.productoId ?? `${p.descripcion}-${i}`} className="border-t">
                        <td className="py-1.5">{p.descripcion}</td>
                        <td className="py-1.5 text-right tabular-nums">
                          {formatCantidad(p.cantidad, p.unidad)}
                        </td>
                        <td className="py-1.5 text-right tabular-nums">{formatARS(p.total)}</td>
                        {conCosto && (
                          <td className="py-1.5 text-right tabular-nums">
                            {p.costo ? pct(p.total - p.costo, p.total) : '—'}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </main>
  )
}
