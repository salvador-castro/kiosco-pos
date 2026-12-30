'use client'

import {
  csvFacturas,
  escribirCsv,
  formatCantidad,
  formatARS,
  formatPesosInput,
  MEDIO_PAGO_LABEL,
  type FacturaExportada,
  type MedioPago,
} from '@kiosco/shared'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useMe } from '@/components/panel/encabezado'
import { VentasPorMedio, VentasPorPeriodo, VentasPorSede } from '@/components/panel/graficos'
import { Shell } from '@/components/panel/shell'
import { Campo, Filtro, Select, Tabla, Td, Th } from '@/components/panel/ui'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/cliente'
import { avisar, avisarError } from '@/lib/toast'

type Agrupacion = 'hora' | 'dia' | 'mes' | 'anio'

interface Reporte {
  desde: string
  hasta: string
  agrupacion: Agrupacion
  resumen: {
    ventas: number
    total: number
    descuentos: number
    ticketPromedio: number
    anuladas: number
    totalAnuladas: number
  }
  porPeriodo: { periodo: string; ventas: number; total: number }[]
  porVendedor: { id: string; nombre: string; ventas: number; total: number }[]
  vendedores: { id: string; nombre: string }[]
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
const MESES = [
  '',
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
]
const AGRUP_LABEL: Record<Agrupacion, string> = {
  hora: 'Por hora',
  dia: 'Por día',
  mes: 'Por mes',
  anio: 'Por año',
}

/** Short label for a bucket key, per grouping: 2026-12-24T14:00 → "24/12 14h", etc. */
const etiquetaPeriodo = (periodo: string, agrupacion: Agrupacion) => {
  if (agrupacion === 'anio') return periodo
  const [fecha, horaMin] = periodo.split('T')
  const [a, m, d] = fecha!.split('-')
  if (agrupacion === 'mes') return `${MESES[Number(m)]} ${a}`
  if (agrupacion === 'hora') return `${d}/${m} ${horaMin?.slice(0, 2)}h`
  return `${d}/${m}`
}
const pct = (parte: number, total: number) =>
  total ? `${Math.round((parte / total) * 100)}%` : '—'

/** A titled panel (replaces the old Card). */
function Bloque({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-6">
      <h2 className="text-title font-semibold">{titulo}</h2>
      {children}
    </section>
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
    [AGRUP_LABEL[r.agrupacion].replace('Por ', 'Período: '), 'Ventas', 'Total'],
    ...r.porPeriodo.map((d) => [d.periodo, String(d.ventas), $(d.total)]),
    [],
    ['Medio de pago', 'Ventas', 'Total'],
    ...r.porMedio.map((m) => [MEDIO_PAGO_LABEL[m.medio], String(m.ventas), $(m.total)]),
    [],
    ['Sede', 'Ventas', 'Total'],
    ...r.porSede.map((s) => [s.nombre, String(s.ventas), $(s.total)]),
    [],
    ['Vendedor', 'Ventas', 'Total'],
    ...r.porVendedor.map((v) => [v.nombre, String(v.ventas), $(v.total)]),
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
  const [perfilId, setPerfilId] = useState('')
  const [agrupacion, setAgrupacion] = useState<Agrupacion>('dia')
  const [sedes, setSedes] = useState<{ id: string; nombre: string }[]>([])
  const [reporte, setReporte] = useState<Reporte | null>(null)
  const [cargando, setCargando] = useState(false)

  const cargar = useCallback(async (d: string, h: string, s: string, p: string, a: Agrupacion) => {
    setCargando(true)
    try {
      const q = new URLSearchParams({
        desde: d,
        hasta: h,
        agrupacion: a,
        ...(s ? { sedeId: s } : {}),
        ...(p ? { perfilId: p } : {}),
      })
      setReporte(await api<Reporte>(`/api/reportes?${q}`))
    } catch (e) {
      avisarError(e)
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
    void cargar(inicio, hoy, '', '', 'dia')
    // Only on load; later changes apply with "Ver".
  }, [me, cargar])

  if (error)
    return (
      <p className="p-6 text-muted-foreground">
        No se pudo cargar la página. Actualizá e intentá de nuevo.
      </p>
    )
  if (!me) return <p className="p-6 text-muted-foreground">Cargando…</p>

  /** Resets filters to the default range (this month) and reloads. */
  const limpiar = () => {
    const hoy = diaAr(new Date())
    const inicio = `${hoy.slice(0, 8)}01`
    setDesde(inicio)
    setHasta(hoy)
    setSedeId('')
    setPerfilId('')
    setAgrupacion('dia')
    void cargar(inicio, hoy, '', '', 'dia')
  }

  // Authorized vouchers (facturas + credit notes) of the range, as a CSV for the accountant.
  const descargarFacturas = async () => {
    if (!desde || !hasta) return
    try {
      const { facturas } = await api<{ facturas: FacturaExportada[] }>(
        `/api/reportes/facturas?desde=${desde}&hasta=${hasta}`,
      )
      if (facturas.length === 0) {
        avisar('No hay facturas emitidas en ese rango.')
        return
      }
      const url = URL.createObjectURL(
        new Blob([csvFacturas(facturas)], { type: 'text/csv;charset=utf-8' }),
      )
      const a = document.createElement('a')
      a.href = url
      a.download = `facturas-${desde}-a-${hasta}.csv`
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      avisarError(e)
    }
  }

  const r = reporte
  const conCosto = r?.productos.some((p) => p.costo !== null) ?? false
  const activos = [sedeId !== '', perfilId !== '', agrupacion !== 'dia'].filter(Boolean).length

  return (
    <Shell me={me} titulo="Reportes">
      <p className="text-muted-foreground">
        Ventas sincronizadas de todas las cajas (las que se hicieron sin internet aparecen cuando
        suben). Días de Argentina.
      </p>

      <Filtro activos={activos}>
        <Campo label="Desde" htmlFor="desde">
          <Input id="desde" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
        </Campo>
        <Campo label="Hasta" htmlFor="hasta">
          <Input id="hasta" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
        </Campo>
        <Campo label="Sede" htmlFor="sede">
          <Select id="sede" value={sedeId} onChange={(e) => setSedeId(e.target.value)}>
            <option value="">Todas</option>
            {sedes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nombre}
              </option>
            ))}
          </Select>
        </Campo>
        <Campo label="Vendedor" htmlFor="vendedor">
          <Select id="vendedor" value={perfilId} onChange={(e) => setPerfilId(e.target.value)}>
            <option value="">Todos</option>
            {(reporte?.vendedores ?? []).map((v) => (
              <option key={v.id} value={v.id}>
                {v.nombre}
              </option>
            ))}
          </Select>
        </Campo>
        <Campo label="Agrupar" htmlFor="agrupacion">
          <Select
            id="agrupacion"
            value={agrupacion}
            onChange={(e) => setAgrupacion(e.target.value as Agrupacion)}
          >
            <option value="hora">Por hora</option>
            <option value="dia">Por día</option>
            <option value="mes">Por mes</option>
            <option value="anio">Por año</option>
          </Select>
        </Campo>
        <Button
          type="button"
          disabled={cargando}
          onClick={() => void cargar(desde, hasta, sedeId, perfilId, agrupacion)}
        >
          {cargando ? 'Cargando…' : 'Ver'}
        </Button>
        <Button type="button" variant="ghost" onClick={limpiar}>
          Limpiar
        </Button>
        {reporte && (
          <Button type="button" variant="outline" onClick={() => descargarCsv(reporte)}>
            Descargar CSV
          </Button>
        )}
        {desde && hasta && (
          <Button type="button" variant="outline" onClick={() => void descargarFacturas()}>
            Facturas para el contador (CSV)
          </Button>
        )}
      </Filtro>

      {r && (
        <>
          <div className="grid gap-6 sm:grid-cols-4">
            {(
              [
                ['Vendido', formatARS(r.resumen.total)],
                ['Ventas', String(r.resumen.ventas)],
                ['Ticket promedio', formatARS(r.resumen.ticketPromedio)],
                ['Descuentos', formatARS(r.resumen.descuentos)],
              ] as const
            ).map(([t, v]) => (
              <div key={t} className="flex flex-col gap-1">
                <span className="text-note text-muted-foreground">{t}</span>
                <span className="text-title font-medium tabular-nums">{v}</span>
              </div>
            ))}
          </div>
          {r.resumen.anuladas > 0 && (
            <p className="text-muted-foreground">
              Anuladas: {r.resumen.anuladas} ({formatARS(r.resumen.totalAnuladas)}), no se cuentan
              arriba.
            </p>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <Bloque titulo="Por medio de pago">
              {r.porMedio.length === 0 ? (
                <p className="text-muted-foreground">Sin ventas.</p>
              ) : (
                <VentasPorMedio datos={r.porMedio} />
              )}
            </Bloque>
            <Bloque titulo="Por sede">
              {r.porSede.length === 0 ? (
                <p className="text-muted-foreground">Sin ventas.</p>
              ) : (
                <VentasPorSede datos={r.porSede} />
              )}
            </Bloque>
          </div>

          <Bloque titulo="Por vendedor">
            {r.porVendedor.length === 0 ? (
              <p className="text-muted-foreground">Sin ventas.</p>
            ) : (
              <VentasPorSede datos={r.porVendedor} />
            )}
          </Bloque>

          <Bloque titulo={AGRUP_LABEL[r.agrupacion]}>
            {r.porPeriodo.length === 0 ? (
              <p className="text-muted-foreground">Sin ventas.</p>
            ) : (
              <VentasPorPeriodo
                datos={r.porPeriodo.map((d) => ({
                  etiqueta: etiquetaPeriodo(d.periodo, r.agrupacion),
                  total: d.total,
                }))}
              />
            )}
          </Bloque>

          <Bloque titulo="Productos más vendidos">
            <p className="text-muted-foreground">
              Importe de cada producto antes de los descuentos sobre el total de la venta.
              {conCosto &&
                ' El margen es estimado: usa el costo actual del producto, no el del día de la venta.'}
            </p>
            {r.productos.length === 0 ? (
              <p className="text-muted-foreground">Sin ventas.</p>
            ) : (
              <Tabla>
                <thead>
                  <tr>
                    <Th>Producto</Th>
                    <Th className="text-right">Cantidad</Th>
                    <Th className="text-right">Vendido</Th>
                    {conCosto && <Th className="text-right">Margen est.</Th>}
                  </tr>
                </thead>
                <tbody>
                  {r.productos.map((p, i) => (
                    <tr key={p.productoId ?? `${p.descripcion}-${i}`}>
                      <Td>{p.descripcion}</Td>
                      <Td className="text-right tabular-nums">
                        {formatCantidad(p.cantidad, p.unidad)}
                      </Td>
                      <Td className="text-right tabular-nums">{formatARS(p.total)}</Td>
                      {conCosto && (
                        <Td className="text-right tabular-nums">
                          {p.costo ? pct(p.total - p.costo, p.total) : '—'}
                        </Td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </Tabla>
            )}
          </Bloque>
        </>
      )}
    </Shell>
  )
}
