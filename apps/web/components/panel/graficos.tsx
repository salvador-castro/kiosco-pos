'use client'

import { formatARS, MEDIO_PAGO_LABEL, type MedioPago } from '@kiosco/shared'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

// Chart text at 13 px, matching the panel's "note" size.
const ejeCls = { fontSize: 13, fill: 'var(--color-muted-foreground)' }
const MILES = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))
const pesosEje = (c: number) => `$${MILES(Math.round(c / 100))}`

/**
 * Round value-axis ticks in pesos ($0, $5k, $10k …) for a max amount in cents. Picks a 1/2/5
 * step so there are ~4–5 ticks and the axis ends on a round number. Returns ticks in cents.
 */
function ticksPesos(maxCents: number): number[] {
  const maxP = Math.max(1, Math.ceil(maxCents / 100))
  const rough = maxP / 4
  const pow = 10 ** Math.floor(Math.log10(rough))
  const mult = rough / pow
  const nice = mult <= 1 ? 1 : mult <= 2 ? 2 : mult <= 5 ? 5 : 10
  const stepP = nice * pow
  const topP = Math.ceil(maxP / stepP) * stepP
  const ticks: number[] = []
  for (let v = 0; v <= topP + stepP / 2; v += stepP) ticks.push(Math.round(v) * 100)
  return ticks
}

/** Common props for a pesos value axis with round ticks. */
function ejePesos(maxCents: number) {
  const ticks = ticksPesos(maxCents)
  return {
    tickFormatter: pesosEje,
    tick: ejeCls,
    tickLine: false,
    axisLine: false,
    ticks,
    domain: [0, ticks[ticks.length - 1]] as [number, number],
    allowDecimals: false,
  }
}

function CajaTooltip({ titulo, valor }: { titulo: string; valor: string }) {
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-note shadow-md">
      <p className="font-medium text-popover-foreground">{titulo}</p>
      <p className="text-muted-foreground">{valor}</p>
    </div>
  )
}

const ddmm = (iso: string) => {
  const [, m, d] = iso.split('-')
  return `${d}/${m}`
}

/** Daily sales total over the range (area). */
export function VentasPorDia({ datos }: { datos: { dia: string; total: number }[] }) {
  const max = Math.max(0, ...datos.map((d) => d.total))
  return (
    <ResponsiveContainer width="100%" height={260}>
      <AreaChart data={datos} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
        <defs>
          <linearGradient id="gVentas" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-chart-1)" stopOpacity={0.35} />
            <stop offset="100%" stopColor="var(--color-chart-1)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <XAxis dataKey="dia" tickFormatter={ddmm} tick={ejeCls} tickLine={false} axisLine={false} />
        <YAxis width={44} {...ejePesos(max)} />
        <Tooltip
          cursor={{ stroke: 'var(--color-border)' }}
          content={({ active, payload }) =>
            active && payload?.length ? (
              <CajaTooltip
                titulo={ddmm(String(payload[0]?.payload.dia))}
                valor={formatARS(Number(payload[0]?.value))}
              />
            ) : null
          }
        />
        <Area
          type="monotone"
          dataKey="total"
          stroke="var(--color-chart-1)"
          strokeWidth={2}
          fill="url(#gVentas)"
        />
      </AreaChart>
    </ResponsiveContainer>
  )
}

/** Sales total per period bucket, already labelled (bars). Works for any grouping. */
export function VentasPorPeriodo({ datos }: { datos: { etiqueta: string; total: number }[] }) {
  const max = Math.max(0, ...datos.map((d) => d.total))
  return (
    <ResponsiveContainer width="100%" height={280}>
      <BarChart data={datos} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
        <XAxis
          dataKey="etiqueta"
          tick={ejeCls}
          tickLine={false}
          axisLine={false}
          interval="preserveStartEnd"
          minTickGap={12}
        />
        <YAxis width={44} {...ejePesos(max)} />
        <Tooltip
          cursor={{ fill: 'var(--color-muted)' }}
          content={({ active, payload }) =>
            active && payload?.length ? (
              <CajaTooltip
                titulo={String(payload[0]?.payload.etiqueta)}
                valor={formatARS(Number(payload[0]?.value))}
              />
            ) : null
          }
        />
        <Bar dataKey="total" radius={[4, 4, 0, 0]} fill="var(--color-chart-1)" maxBarSize={48} />
      </BarChart>
    </ResponsiveContainer>
  )
}

/** Sales total by sede (horizontal bars). */
export function VentasPorSede({ datos }: { datos: { nombre: string; total: number }[] }) {
  const max = Math.max(0, ...datos.map((d) => d.total))
  return (
    <ResponsiveContainer width="100%" height={Math.max(160, datos.length * 46)}>
      <BarChart data={datos} layout="vertical" margin={{ top: 4, right: 12, left: 4, bottom: 4 }}>
        <XAxis type="number" {...ejePesos(max)} />
        <YAxis
          type="category"
          dataKey="nombre"
          tick={ejeCls}
          tickLine={false}
          axisLine={false}
          width={90}
        />
        <Tooltip
          cursor={{ fill: 'var(--color-muted)' }}
          content={({ active, payload }) =>
            active && payload?.length ? (
              <CajaTooltip
                titulo={String(payload[0]?.payload.nombre)}
                valor={formatARS(Number(payload[0]?.value))}
              />
            ) : null
          }
        />
        <Bar dataKey="total" radius={[0, 6, 6, 0]} fill="var(--color-chart-1)" barSize={22} />
      </BarChart>
    </ResponsiveContainer>
  )
}

/** Sales total by payment method (bars, one uniform dark grey — hue carries no meaning). */
export function VentasPorMedio({ datos }: { datos: { medio: MedioPago; total: number }[] }) {
  const d = datos.map((x) => ({ ...x, nombre: MEDIO_PAGO_LABEL[x.medio] }))
  const max = Math.max(0, ...d.map((x) => x.total))
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={d} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
        <XAxis dataKey="nombre" tick={ejeCls} tickLine={false} axisLine={false} interval={0} />
        <YAxis width={44} {...ejePesos(max)} />
        <Tooltip
          cursor={{ fill: 'var(--color-muted)' }}
          content={({ active, payload }) =>
            active && payload?.length ? (
              <CajaTooltip
                titulo={String(payload[0]?.payload.nombre)}
                valor={formatARS(Number(payload[0]?.value))}
              />
            ) : null
          }
        />
        <Bar dataKey="total" radius={[6, 6, 0, 0]} fill="var(--color-chart-1)" maxBarSize={48} />
      </BarChart>
    </ResponsiveContainer>
  )
}
