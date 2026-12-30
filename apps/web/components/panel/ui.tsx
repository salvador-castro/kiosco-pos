'use client'

import { SlidersHorizontal } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Shared panel primitives, built once on the 8 px grid and the four-size type scale:
 * page title, data table, icon button, labelled field, select and a collapsible filter.
 * Every screen composes these so the panel reads as a single visual system.
 */

/** Page title (24/32). Its left edge is the content's left edge; actions sit on the right. */
export function Titulo({
  children,
  accion,
}: {
  children: React.ReactNode
  accion?: React.ReactNode
}) {
  return (
    <div className="flex min-h-12 flex-wrap items-center justify-between gap-4">
      <h1 className="text-title font-semibold">{children}</h1>
      {accion}
    </div>
  )
}

/** Table scaffold: full width, flush left so the first column aligns with the title. */
export function Tabla({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className="w-full overflow-x-auto">
      <table className={cn('w-full border-collapse text-left', className)}>{children}</table>
    </div>
  )
}

/** Column header (13/16, grey). 48 px tall. */
export function Th({ children, className }: { children?: React.ReactNode; className?: string }) {
  return (
    <th
      className={cn(
        'h-12 border-b border-border px-4 text-note font-medium text-muted-foreground first:pl-0',
        className,
      )}
    >
      {children}
    </th>
  )
}

/** Body cell. Rows are 56 px tall (h-14 on the cell). */
export function Td({ children, className }: { children?: React.ReactNode; className?: string }) {
  return (
    <td className={cn('h-14 border-b border-border px-4 align-middle first:pl-0', className)}>
      {children}
    </td>
  )
}

/** 48×48 icon button with tooltip and accessible label. */
export function BotonIcono({
  etiqueta,
  children,
  className,
  ...props
}: { etiqueta: string } & React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      aria-label={etiqueta}
      title={etiqueta}
      className={cn(
        'inline-flex size-12 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  )
}

/** A field with its label (13/16) above the control. */
export function Campo({
  label,
  htmlFor,
  children,
  className,
}: {
  label: string
  htmlFor?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <label htmlFor={htmlFor} className="text-note font-medium text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  )
}

/** Native select styled like the Input (48 px tall, body size). */
export function Select({ className, ...props }: React.ComponentProps<'select'>) {
  return (
    <select
      className={cn(
        'h-12 min-w-0 rounded-md border border-input bg-transparent px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30',
        className,
      )}
      {...props}
    />
  )
}

/**
 * Collapsed-by-default filter. The toggle shows the number of active filters while closed;
 * the page supplies the fields (and its own "Limpiar") as children.
 */
export function Filtro({ activos, children }: { activos: number; children: React.ReactNode }) {
  const [abierto, setAbierto] = React.useState(false)
  return (
    <div className="flex flex-col gap-4">
      <Button
        type="button"
        variant="outline"
        className="self-start"
        aria-expanded={abierto}
        onClick={() => setAbierto((v) => !v)}
      >
        <SlidersHorizontal />
        Filtros
        {!abierto && activos > 0 ? ` (${activos})` : ''}
      </Button>
      {abierto && <div className="flex flex-wrap items-end gap-4">{children}</div>}
    </div>
  )
}
