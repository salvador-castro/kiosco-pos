import {
  formatARS,
  MEDIO_PAGO_LABEL,
  MEDIOS_COBRO_VENTA,
  parsePesos,
  resolverPagos,
  type MedioPago,
  type PagoIngresado,
} from '@kiosco/shared'
import { X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** Letter shortcuts (the amount input is numeric, so letters never collide). */
const TECLA_MEDIO: Record<(typeof MEDIOS_COBRO_VENTA)[number], string> = {
  efectivo: 'E',
  debito: 'D',
  qr_mp: 'Q',
  transferencia: 'T',
  vale: 'V',
}

/**
 * F2. Enter with an amount adds a payment; Enter with the input empty adds the remaining
 * amount in the selected method, and once covered, confirms. Quick cash sale: F2, Enter,
 * Enter. Backspace on an empty input removes the last payment.
 */
export function CobroDialog({
  total,
  onConfirmar,
  onCerrar,
}: {
  total: number
  onConfirmar(pagos: PagoIngresado[]): Promise<void>
  onCerrar(): void
}) {
  const [medio, setMedio] = useState<MedioPago>('efectivo')
  const [pagos, setPagos] = useState<PagoIngresado[]>([])
  const [texto, setTexto] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  const pagado = pagos.reduce((acc, p) => acc + p.monto, 0)
  const restante = Math.max(total - pagado, 0)
  const resultado = resolverPagos(total, pagos)
  const cubierto = resultado.ok

  const agregar = (monto: number) => {
    const nuevos = [...pagos, { medio, monto }]
    const r = resolverPagos(total, nuevos)
    if (!r.ok && r.restante === 0) return setError(r.error)
    setPagos(nuevos)
    setTexto('')
    setError(null)
  }

  const enter = async () => {
    if (guardando) return
    const t = texto.trim()
    if (t) {
      const monto = parsePesos(t)
      if (!monto) return setError('Importe inválido (ej.: 1.234,50)')
      return agregar(monto)
    }
    if (!cubierto) return agregar(restante)
    setGuardando(true)
    try {
      await onConfirmar(pagos)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !guardando && onCerrar()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Cobrar</DialogTitle>
          <DialogDescription>
            Enter vacío agrega lo que falta con el medio elegido; con todo cubierto, confirma.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg bg-muted p-4 text-center">
          <p className="text-sm text-muted-foreground">Total</p>
          <p className="text-4xl font-semibold tabular-nums">{formatARS(total)}</p>
        </div>

        <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label="Medio de pago">
          {MEDIOS_COBRO_VENTA.map((m) => (
            <Button
              key={m}
              type="button"
              role="radio"
              aria-checked={medio === m}
              variant={medio === m ? 'default' : 'outline'}
              className="h-auto flex-col gap-0.5 px-1 py-2 text-xs whitespace-normal"
              onClick={() => setMedio(m)}
            >
              <span className="font-mono text-[10px] opacity-70">{TECLA_MEDIO[m]}</span>
              {MEDIO_PAGO_LABEL[m]}
            </Button>
          ))}
        </div>

        <Input
          autoFocus
          inputMode="decimal"
          aria-label="Monto"
          className="h-12 text-2xl tabular-nums"
          placeholder={restante > 0 ? formatARS(restante) : 'Enter para confirmar'}
          value={texto}
          disabled={guardando}
          onChange={(e) => {
            // Letters pick the method; only amount characters are kept.
            const letra = e.target.value.slice(-1).toUpperCase()
            const m = MEDIOS_COBRO_VENTA.find((x) => TECLA_MEDIO[x] === letra)
            if (m) return setMedio(m)
            setTexto(e.target.value.replace(/[^\d.,$\s]/g, ''))
            setError(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void enter()
            } else if (e.key === 'Backspace' && texto === '' && pagos.length > 0) {
              setPagos(pagos.slice(0, -1))
              setError(null)
            }
          }}
        />
        <p className="min-h-5 text-sm text-destructive" role="alert">
          {error}
        </p>

        {pagos.length > 0 && (
          <ul className="divide-y rounded-lg border">
            {(resultado.ok ? resultado.pagos : pagos.map((p) => ({ ...p, vuelto: 0 }))).map(
              (p, i) => (
                <li key={i} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span>{MEDIO_PAGO_LABEL[p.medio]}</span>
                  <span className="ml-auto tabular-nums">{formatARS(pagos[i]?.monto ?? 0)}</span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Quitar pago"
                    onClick={() => setPagos(pagos.filter((_, j) => j !== i))}
                  >
                    <X />
                  </Button>
                </li>
              ),
            )}
          </ul>
        )}

        <div className="grid grid-cols-2 gap-3 text-center">
          <div className={cn('rounded-lg border p-3', restante > 0 && 'border-destructive')}>
            <p className="text-xs text-muted-foreground">Falta</p>
            <p className="text-xl font-semibold tabular-nums">{formatARS(restante)}</p>
          </div>
          <div className={cn('rounded-lg border p-3', cubierto && 'border-primary bg-primary/5')}>
            <p className="text-xs text-muted-foreground">Vuelto</p>
            <p className="text-xl font-semibold tabular-nums">
              {formatARS(resultado.ok ? resultado.vuelto : 0)}
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onCerrar} disabled={guardando}>
            Volver (Esc)
          </Button>
          <Button onClick={() => void enter()} disabled={!cubierto || guardando}>
            {guardando ? 'Guardando…' : 'Confirmar (Enter)'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
