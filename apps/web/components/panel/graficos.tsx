'use client'

import { formatARS, MEDIO_PAGO_LABEL, type MedioPago } from '@kiosco/shared'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

const ejeCls = { fontSize: 11, fill: 'var(--color-muted-foreground)' }
const MILES = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))
const pesosEje = (c: number) => `$${MILES(Math.round(c / 100))}`

function CajaTooltip({ titulo, valor }: { titulo: string; valor: string }) {
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-md">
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
        <YAxis
          tickFormatter={pesosEje}
          tick={ejeCls}
          tickLine={false}
          axisLine={false}
          width={44}
        />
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
        <YAxis
          tickFormatter={pesosEje}
          tick={ejeCls}
          tickLine={false}
          axisLine={false}
          width={44}
        />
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
        <Bar dataKey="total" radius={[4, 4, 0, 0]} fill="var(--color-chart-1)" />
      </BarChart>
    </ResponsiveContainer>
  )
}

/** Sales total by sede (horizontal bars). */
export function VentasPorSede({ datos }: { datos: { nombre: string; total: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={Math.max(160, datos.length * 46)}>
      <BarChart data={datos} layout="vertical" margin={{ top: 4, right: 12, left: 4, bottom: 4 }}>
        <XAxis
          type="number"
          tickFormatter={pesosEje}
          tick={ejeCls}
          tickLine={false}
          axisLine={false}
        />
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

const COLORES = [
  'var(--color-chart-1)',
  'var(--color-chart-2)',
  'var(--color-chart-3)',
  'var(--color-chart-4)',
  'var(--color-chart-5)',
]

/** Sales total by payment method (bars, one colour each). */
export function VentasPorMedio({ datos }: { datos: { medio: MedioPago; total: number }[] }) {
  const d = datos.map((x) => ({ ...x, nombre: MEDIO_PAGO_LABEL[x.medio] }))
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={d} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
        <XAxis dataKey="nombre" tick={ejeCls} tickLine={false} axisLine={false} interval={0} />
        <YAxis
          tickFormatter={pesosEje}
          tick={ejeCls}
          tickLine={false}
          axisLine={false}
          width={44}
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
        <Bar dataKey="total" radius={[6, 6, 0, 0]} barSize={48}>
          {d.map((_, i) => (
            <Cell key={i} fill={COLORES[i % COLORES.length]} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}
