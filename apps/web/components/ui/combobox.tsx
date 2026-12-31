'use client'

import * as React from 'react'
import { cn } from '@/lib/utils'
import { Check, ChevronsUpDown, Search } from 'lucide-react'
import { Popover as PopoverPrimitive } from 'radix-ui'

export interface Opcion {
  value: string
  label: string
}

/** A select with a search box: pick one option from a filterable list. */
export function Combobox({
  value,
  onChange,
  options,
  placeholder = 'Elegí…',
  vacioLabel,
  sinResultados = 'Sin resultados',
  id,
  className,
  disabled,
}: {
  value: string
  onChange: (value: string) => void
  options: Opcion[]
  placeholder?: string
  /** When set, adds an option with empty value and this label (e.g. "Sin proveedor"). */
  vacioLabel?: string
  sinResultados?: string
  id?: string
  className?: string
  disabled?: boolean
}) {
  const [abierto, setAbierto] = React.useState(false)
  const [busqueda, setBusqueda] = React.useState('')

  const todas: Opcion[] =
    vacioLabel !== undefined ? [{ value: '', label: vacioLabel }, ...options] : options
  const seleccion = todas.find((o) => o.value === value)
  const filtradas = busqueda.trim()
    ? todas.filter((o) => o.label.toLowerCase().includes(busqueda.trim().toLowerCase()))
    : todas

  function elegir(v: string) {
    onChange(v)
    setAbierto(false)
    setBusqueda('')
  }

  return (
    <PopoverPrimitive.Root
      open={abierto}
      onOpenChange={(o) => {
        setAbierto(o)
        if (!o) setBusqueda('')
      }}
    >
      <PopoverPrimitive.Trigger
        id={id}
        type="button"
        disabled={disabled}
        className={cn(
          'flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-transparent px-3 text-sm',
          'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
          'disabled:pointer-events-none disabled:opacity-50',
          className,
        )}
      >
        <span className={cn('truncate', !seleccion && 'text-muted-foreground')}>
          {seleccion ? seleccion.label : placeholder}
        </span>
        <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          className="z-50 w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
        >
          <div className="flex items-center gap-2 border-b px-3">
            <Search className="size-4 shrink-0 opacity-50" />
            <input
              autoFocus
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && filtradas[0]) {
                  e.preventDefault()
                  elegir(filtradas[0].value)
                }
              }}
              placeholder="Buscar…"
              className="h-9 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div className="max-h-60 overflow-y-auto p-1">
            {filtradas.length === 0 ? (
              <p className="px-2 py-2 text-sm text-muted-foreground">{sinResultados}</p>
            ) : (
              filtradas.map((o) => (
                <button
                  key={o.value || '__vacio'}
                  type="button"
                  onClick={() => elegir(o.value)}
                  className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
                >
                  <Check
                    className={cn('size-4', o.value === value ? 'opacity-100' : 'opacity-0')}
                  />
                  <span className={cn('truncate', !o.value && 'text-muted-foreground')}>
                    {o.label}
                  </span>
                </button>
              ))
            )}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
