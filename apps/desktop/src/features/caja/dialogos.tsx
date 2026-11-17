import {
  formatARS,
  formatPesosInput,
  formatPorcentajeInput,
  parsePesos,
  parsePorcentaje,
} from '@kiosco/shared'
import type { DescuentoVenta } from '@kiosco/shared'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** Single-value dialog (quantity, weight, price). `parse` returns the value or an error. */
export function EntradaDialog<T>({
  titulo,
  descripcion,
  etiqueta,
  inicial = '',
  sufijo,
  parse,
  onConfirmar,
  onCerrar,
}: {
  titulo: string
  descripcion?: React.ReactNode
  etiqueta: string
  inicial?: string
  sufijo?: string
  parse(texto: string): { ok: true; valor: T } | { ok: false; error: string }
  onConfirmar(valor: T): void
  onCerrar(): void
}) {
  const [texto, setTexto] = useState(inicial)
  const [error, setError] = useState<string | null>(null)

  const confirmar = () => {
    const r = parse(texto)
    if (r.ok) onConfirmar(r.valor)
    else setError(r.error)
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          {descripcion && <DialogDescription>{descripcion}</DialogDescription>}
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            confirmar()
          }}
          className="space-y-2"
        >
          <label className="text-sm font-medium" htmlFor="entrada">
            {etiqueta}
          </label>
          <div className="flex items-center gap-2">
            <Input
              id="entrada"
              autoFocus
              inputMode="decimal"
              className="h-12 text-2xl tabular-nums"
              value={texto}
              onFocus={(e) => e.target.select()}
              onChange={(e) => {
                setTexto(e.target.value)
                setError(null)
              }}
            />
            {sufijo && <span className="text-muted-foreground">{sufijo}</span>}
          </div>
          <p className="min-h-5 text-sm text-destructive" role="alert">
            {error}
          </p>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>
            Cancelar (Esc)
          </Button>
          <Button onClick={confirmar}>Aceptar (Enter)</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** F6: discount on the whole sale, in % or $. 0 / empty removes it. */
export function DescuentoDialog({
  subtotal,
  actual,
  topeBps,
  onConfirmar,
  onCerrar,
}: {
  subtotal: number
  actual: DescuentoVenta | null
  topeBps: number
  onConfirmar(d: { tipo: DescuentoVenta['tipo']; valor: number } | null): void
  onCerrar(): void
}) {
  const [tipo, setTipo] = useState<DescuentoVenta['tipo']>(actual?.tipo ?? 'porcentaje')
  const [texto, setTexto] = useState(
    actual
      ? actual.tipo === 'porcentaje'
        ? formatPorcentajeInput(actual.valor)
        : formatPesosInput(actual.valor)
      : '',
  )
  const [error, setError] = useState<string | null>(null)

  const confirmar = () => {
    if (texto.trim() === '' || /^0+([.,]0*)?$/.test(texto.trim())) return onConfirmar(null)
    const valor = tipo === 'porcentaje' ? parsePorcentaje(texto) : parsePesos(texto)
    if (valor === null || valor <= 0) return setError('Valor inválido')
    if (tipo === 'porcentaje' && valor > 10_000) return setError('No puede superar el 100%')
    if (tipo === 'monto' && valor > subtotal) return setError('No puede superar el subtotal')
    onConfirmar({ tipo, valor })
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Descuento sobre el total</DialogTitle>
          <DialogDescription>
            Subtotal {formatARS(subtotal)}.{' '}
            {topeBps > 0
              ? `Hasta ${formatPorcentajeInput(topeBps)}% sin autorización.`
              : 'Requiere autorización de un encargado.'}{' '}
            Vacío o 0 quita el descuento.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2">
          {(['porcentaje', 'monto'] as const).map((t) => (
            <Button
              key={t}
              type="button"
              variant={tipo === t ? 'default' : 'outline'}
              onClick={() => setTipo(t)}
            >
              {t === 'porcentaje' ? 'Porcentaje (%)' : 'Monto ($)'}
            </Button>
          ))}
        </div>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            confirmar()
          }}
        >
          <div className="flex items-center gap-2">
            {tipo === 'monto' && <span className="text-muted-foreground">$</span>}
            <Input
              autoFocus
              inputMode="decimal"
              className={cn('h-12 text-2xl tabular-nums')}
              value={texto}
              onFocus={(e) => e.target.select()}
              onChange={(e) => {
                setTexto(e.target.value)
                setError(null)
              }}
            />
            {tipo === 'porcentaje' && <span className="text-muted-foreground">%</span>}
          </div>
          <p className="mt-2 min-h-5 text-sm text-destructive" role="alert">
            {error}
          </p>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>
            Cancelar (Esc)
          </Button>
          <Button onClick={confirmar}>Aplicar (Enter)</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
