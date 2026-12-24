import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

/** A metric tile for the dashboard: label, big value, an icon and an optional hint. */
export function Kpi({
  etiqueta,
  valor,
  icono: Icono,
  hint,
  tono = 'primary',
}: {
  etiqueta: string
  valor: string
  icono: LucideIcon
  hint?: string
  tono?: 'primary' | 'success' | 'warning' | 'destructive'
}) {
  const tonos = {
    primary: 'bg-primary/10 text-primary',
    success: 'bg-success/10 text-success',
    warning: 'bg-warning/15 text-warning',
    destructive: 'bg-destructive/10 text-destructive',
  }
  return (
    <div className="flex items-center gap-4 rounded-xl border border-border bg-card p-5">
      <div
        className={cn('flex size-12 shrink-0 items-center justify-center rounded-xl', tonos[tono])}
      >
        <Icono className="size-6" />
      </div>
      <div className="min-w-0">
        <p className="text-sm text-muted-foreground">{etiqueta}</p>
        <p className="truncate text-2xl font-semibold tabular-nums">{valor}</p>
        {hint && <p className="truncate text-xs text-muted-foreground">{hint}</p>}
      </div>
    </div>
  )
}
