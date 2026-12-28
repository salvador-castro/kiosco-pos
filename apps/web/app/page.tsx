'use client'

import { formatARS, type MedioPago } from '@kiosco/shared'
import { AlertTriangle, Boxes, Receipt, ShoppingCart, Store, TrendingUp } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { type Me } from '@/components/panel/encabezado'
import { VentasPorDia, VentasPorMedio, VentasPorSede } from '@/components/panel/graficos'
import { Kpi } from '@/components/panel/kpi'
import { Shell } from '@/components/panel/shell'
import { api, esSinSesion } from '@/lib/cliente'
import { avisarError } from '@/lib/toast'

interface Reporte {
  resumen: { ventas: number; total: number; ticketPromedio: number }
  porPeriodo: { periodo: string; total: number }[]
  porSede: { nombre: string; total: number }[]
  porMedio: { medio: MedioPago; total: number }[]
}

interface Envio {
  id: string
  numero: number
  sede: string
  estado: string
  recibidoEn: string | null
  items: { producto: string; enviado: number; recibido: number | null }[]
}
interface RecepcionDif {
  id: string
  numero: number
  sede: string
  recibidoEn: string | null
  items: { producto: string; enviado: number; recibido: number }[]
}

/** Thousandths → "12" or "0,25". */
const cant = (m: number) => (m / 1000).toLocaleString('es-AR', { maximumFractionDigits: 3 })

function Panel({
  titulo,
  accion,
  children,
}: {
  titulo: string
  accion?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-muted-foreground">{titulo}</h2>
        {accion}
      </div>
      {children}
    </div>
  )
}

export default function InicioPage() {
  const router = useRouter()
  const [me, setMe] = useState<Me | null>(null)
  const [reporte, setReporte] = useState<Reporte | null>(null)
  const [faltantes, setFaltantes] = useState<number | null>(null)
  const [recepcionesDif, setRecepcionesDif] = useState<RecepcionDif[]>([])
  const [sinReportes, setSinReportes] = useState(false)
  const [error, setError] = useState(false)

  useEffect(() => {
    const hasta = new Date()
    const desde = new Date(hasta.getTime() - 29 * 86_400_000)
    const f = (d: Date) => d.toISOString().slice(0, 10)
    void (async () => {
      try {
        setMe(await api<Me>('/api/me'))
      } catch (e) {
        if (esSinSesion(e)) router.replace('/login')
        else {
          setError(true)
          avisarError(e)
        }
        return
      }
      try {
        setReporte(await api<Reporte>(`/api/reportes?desde=${f(desde)}&hasta=${f(hasta)}`))
      } catch {
        setSinReportes(true)
      }
      try {
        const r = await api<{ faltantes: number }>('/api/existencias?faltantes=1')
        setFaltantes(r.faltantes)
      } catch {
        /* optional widget */
      }
      try {
        const { envios } = await api<{ envios: Envio[] }>('/api/envios')
        const difs = envios
          .filter((e) => e.estado === 'recibido')
          .map((e) => ({
            id: e.id,
            numero: e.numero,
            sede: e.sede,
            recibidoEn: e.recibidoEn,
            items: e.items
              .filter((i) => i.recibido !== null && i.recibido !== i.enviado)
              .map((i) => ({ producto: i.producto, enviado: i.enviado, recibido: i.recibido! })),
          }))
          .filter((e) => e.items.length > 0)
          .slice(0, 8)
        setRecepcionesDif(difs)
      } catch {
        /* optional widget (needs envios.gestionar) */
      }
    })()
  }, [router])

  if (error)
    return (
      <p className="p-6 text-muted-foreground">
        No se pudo cargar la página. Actualizá e intentá de nuevo.
      </p>
    )
  if (!me) return <p className="p-6 text-muted-foreground">Cargando…</p>

  const r = reporte
  return (
    <Shell me={me} titulo="Inicio">
      <div className="flex flex-col gap-6">
        <div>
          <p className="text-sm text-muted-foreground">Resumen de los últimos 30 días</p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Kpi
            etiqueta="Vendido (30 días)"
            valor={r ? formatARS(r.resumen.total) : '—'}
            icono={TrendingUp}
          />
          <Kpi
            etiqueta="Ventas"
            valor={r ? String(r.resumen.ventas) : '—'}
            icono={ShoppingCart}
            tono="success"
          />
          <Kpi
            etiqueta="Ticket promedio"
            valor={r ? formatARS(r.resumen.ticketPromedio) : '—'}
            icono={Receipt}
          />
          <Kpi
            etiqueta="Faltantes"
            valor={faltantes === null ? '—' : String(faltantes)}
            icono={faltantes ? AlertTriangle : Boxes}
            tono={faltantes ? 'warning' : 'primary'}
            hint={faltantes ? 'Productos en o bajo el mínimo' : 'Stock al día'}
          />
        </div>

        {recepcionesDif.length > 0 && (
          <div className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-warning/10 p-5">
            <div className="flex items-center gap-2">
              <AlertTriangle className="size-4 text-warning" />
              <h2 className="text-sm font-semibold">
                Recepciones con diferencias ({recepcionesDif.length})
              </h2>
              <Link href="/compras" className="ml-auto text-xs text-primary hover:underline">
                Ver envíos
              </Link>
            </div>
            <ul className="flex flex-col gap-2 text-sm">
              {recepcionesDif.map((e) => (
                <li key={e.id} className="flex flex-col gap-0.5">
                  <span className="font-medium">
                    Envío #{e.numero} · {e.sede}
                    {e.recibidoEn && (
                      <span className="font-normal text-muted-foreground">
                        {' '}
                        · {new Date(e.recibidoEn).toLocaleDateString('es-AR')}
                      </span>
                    )}
                  </span>
                  <span className="text-muted-foreground">
                    {e.items
                      .map(
                        (i) =>
                          `${i.producto}: envió ${cant(i.enviado)}, recibió ${cant(i.recibido)}`,
                      )
                      .join(' · ')}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {sinReportes ? (
          <Panel titulo="Ventas">
            <p className="text-sm text-muted-foreground">
              No tenés permiso para ver los reportes de ventas.
            </p>
          </Panel>
        ) : (
          <>
            <Panel
              titulo="Ventas por día"
              accion={
                <Link href="/reportes" className="text-xs text-primary hover:underline">
                  Ver reportes
                </Link>
              }
            >
              {r && r.porPeriodo.length > 0 ? (
                <VentasPorDia
                  datos={r.porPeriodo.map((p) => ({ dia: p.periodo, total: p.total }))}
                />
              ) : (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  Todavía no hay ventas en el período.
                </p>
              )}
            </Panel>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Panel titulo="Ventas por sede">
                {r && r.porSede.length > 0 ? (
                  <VentasPorSede datos={r.porSede} />
                ) : (
                  <p className="py-10 text-center text-sm text-muted-foreground">Sin datos.</p>
                )}
              </Panel>
              <Panel titulo="Por medio de pago">
                {r && r.porMedio.length > 0 ? (
                  <VentasPorMedio datos={r.porMedio} />
                ) : (
                  <p className="py-10 text-center text-sm text-muted-foreground">Sin datos.</p>
                )}
              </Panel>
            </div>
          </>
        )}

        <Panel titulo="Accesos" accion={<Store className="size-4 text-muted-foreground" />}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { ruta: '/sedes', nombre: 'Sedes y cajas' },
              { ruta: '/productos', nombre: 'Productos' },
              { ruta: '/stock', nombre: 'Stock' },
              { ruta: '/reportes', nombre: 'Reportes' },
            ].map((a) => (
              <Link
                key={a.ruta}
                href={a.ruta}
                className="rounded-lg border border-border bg-background px-4 py-3 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                {a.nombre}
              </Link>
            ))}
          </div>
        </Panel>
      </div>
    </Shell>
  )
}
