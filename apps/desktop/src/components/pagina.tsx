import { cn } from '@/lib/utils'

/** Standard page frame: title, optional actions on the right, content. */
export function Pagina({
  titulo,
  descripcion,
  acciones,
  className,
  children,
}: {
  titulo: string
  descripcion?: React.ReactNode
  acciones?: React.ReactNode
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn('mx-auto max-w-6xl space-y-4 p-6', className)}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">{titulo}</h2>
          {descripcion && <p className="text-sm text-muted-foreground">{descripcion}</p>}
        </div>
        {acciones && <div className="flex items-center gap-2">{acciones}</div>}
      </div>
      {children}
    </div>
  )
}

/** Empty / loading / error states inside a table area. */
export function EstadoVacio({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
      {children}
    </div>
  )
}
