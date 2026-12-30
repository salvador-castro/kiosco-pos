'use client'

import { formatARS } from '@kiosco/shared'
import {
  AlertTriangle,
  Boxes,
  type LucideIcon,
  Package,
  Receipt,
  ShoppingCart,
  Store,
  TrendingUp,
} from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { type Me } from '@/components/panel/encabezado'
import { Shell } from '@/components/panel/shell'
import { api, esSinSesion } from '@/lib/cliente'
import { avisarError } from '@/lib/toast'

interface Resumen {
  resumen: { ventas: number; total: number; ticketPromedio: number }
}

/** yyyy-mm-dd of a date in Argentina. */
const diaAr = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(d)

/** Pesos (from cents) shortened for the hero when it must fit a phone: "$1,2 M", "$345 k". */
function abreviar(cents: number) {
  const p = cents / 100
  if (p >= 1_000_000)
    return `${(p / 1_000_000).toLocaleString('es-AR', { maximumFractionDigits: 1 })} M`
  if (p >= 10_000) return `${Math.round(p / 1000).toLocaleString('es-AR')} k`
  return p.toLocaleString('es-AR', { maximumFractionDigits: 0 })
}

/** A list line: line icon, name on the left, value on the right. 56 px tall. */
function Linea({
  icono: Icono,
  nombre,
  valor,
  href,
}: {
  icono: LucideIcon
  nombre: string
  valor: string
  href?: string
}) {
  const fila = (
    <div className="flex h-14 items-center gap-3 border-b border-border">
      <Icono className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.5} />
      <span>{nombre}</span>
      <span className="ml-auto tabular-nums">{valor}</span>
    </div>
  )
  return href ? (
    <Link href={href} className="transition-colors hover:text-foreground">
      {fila}
    </Link>
  ) : (
    fila
  )
}

export default function InicioPage() {
  const router = useRouter()
  const [me, setMe] = useState<Me | null>(null)
  const [hoy, setHoy] = useState<Resumen | null>(null)
  const [semana, setSemana] = useState<Resumen | null>(null)
  const [mes, setMes] = useState<Resumen | null>(null)
  const [faltantes, setFaltantes] = useState<number | null>(null)
  const [sinVentas, setSinVentas] = useState(false)
  const [error, setError] = useState(false)

  useEffect(() => {
    const ahora = new Date()
    const d0 = diaAr(ahora)
    const d7 = diaAr(new Date(ahora.getTime() - 7 * 86_400_000))
    const d30 = diaAr(new Date(ahora.getTime() - 29 * 86_400_000))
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
        const [h, s, m] = await Promise.all([
          api<Resumen>(`/api/reportes?desde=${d0}&hasta=${d0}`),
          api<Resumen>(`/api/reportes?desde=${d7}&hasta=${d7}`),
          api<Resumen>(`/api/reportes?desde=${d30}&hasta=${d0}`),
        ])
        setHoy(h)
        setSemana(s)
        setMes(m)
      } catch {
        setSinVentas(true)
      }
      try {
        setFaltantes((await api<{ faltantes: number }>('/api/existencias?faltantes=1')).faltantes)
      } catch {
        /* optional widget */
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

  const totalHoy = hoy?.resumen.total ?? 0
  const totalSemana = semana?.resumen.total ?? 0
  const soloNum = formatARS(totalHoy).replace(/^\$\s?/, '')

  // Comparison against the same weekday last week (a real reference, not an invented goal).
  let comparacion: string
  if (sinVentas) comparacion = 'No tenés permiso para ver las ventas.'
  else if (!hoy) comparacion = 'Cargando…'
  else if (totalSemana === 0)
    comparacion = 'El mismo día de la semana pasada no hubo ventas para comparar.'
  else {
    const dif = Math.round(((totalHoy - totalSemana) / totalSemana) * 100)
    const signo = dif > 0 ? `+${dif}` : String(dif)
    comparacion = `${signo}% respecto del mismo día de la semana pasada (${formatARS(totalSemana)}).`
  }

  return (
    <Shell me={me}>
      <section className="flex flex-col gap-2">
        <p className="text-note text-muted-foreground">¿Cuánto se vendió hoy?</p>
        <p className="leading-none">
          <span className="align-top text-title text-muted-foreground">$</span>
          <span className="text-display font-medium">
            <span className="sm:hidden">{abreviar(totalHoy).replace(/^\$\s?/, '')}</span>
            <span className="hidden sm:inline">{soloNum}</span>
          </span>
        </p>
        <p className="text-note text-muted-foreground sm:hidden">{formatARS(totalHoy)}</p>
        <p className="text-muted-foreground">{comparacion}</p>
      </section>

      <section className="flex flex-col">
        <Linea
          icono={ShoppingCart}
          nombre="Ventas de hoy"
          valor={hoy ? String(hoy.resumen.ventas) : '—'}
        />
        <Linea
          icono={Receipt}
          nombre="Ticket promedio de hoy"
          valor={hoy ? formatARS(hoy.resumen.ticketPromedio) : '—'}
        />
        <Linea
          icono={TrendingUp}
          nombre="Vendido en 30 días"
          valor={mes ? formatARS(mes.resumen.total) : '—'}
          href="/reportes"
        />
        <Linea
          icono={faltantes ? AlertTriangle : Boxes}
          nombre="Faltantes de stock"
          valor={faltantes === null ? '—' : String(faltantes)}
          href="/stock"
        />
      </section>

      <section className="flex flex-col">
        <Linea icono={Store} nombre="Sedes y cajas" valor="" href="/sedes" />
        <Linea icono={Package} nombre="Productos" valor="" href="/productos" />
        <Linea icono={Boxes} nombre="Stock" valor="" href="/stock" />
        <Linea icono={TrendingUp} nombre="Reportes" valor="" href="/reportes" />
      </section>
    </Shell>
  )
}
