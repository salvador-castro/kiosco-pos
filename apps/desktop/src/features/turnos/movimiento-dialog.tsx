import { can, formatARS, parsePesos } from '@kiosco/shared'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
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
import { db } from '@/db/client'
import { registrarMovimientoCaja, type TurnoAbierto } from '@/db/repos/turnos'
import { solicitarAutorizacion } from '@/features/autorizacion/solicitud'
import { useActor } from '@/hooks/use-actor'
import { avisarErrorImpresion, imprimirMovimiento } from '@/impresion/servicio'
import { mensajeError } from '@/lib/errores'
import { cn } from '@/lib/utils'
import { useSesion } from '@/stores/sesion'

type Tipo = 'retiro' | 'ingreso'

/**
 * F7: cash withdrawal or deposit in the current shift. Reason always required. A cajero's
 * withdrawal asks for an encargado PIN; it can never exceed the expected cash.
 */
export function MovimientoDialog({ turno, onCerrar }: { turno: TurnoAbierto; onCerrar(): void }) {
  const actor = useActor()
  const perfil = useSesion((s) => s.perfil)
  const queryClient = useQueryClient()
  const [tipo, setTipo] = useState<Tipo>('retiro')
  const [monto, setMonto] = useState('')
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  const necesitaPin = tipo === 'retiro' && !can(perfil, 'caja.modificar_precio')

  const guardar = async () => {
    const cts = parsePesos(monto)
    if (cts === null || cts <= 0) return setError('Ingresá un monto mayor a cero')
    if (motivo.trim().length < 3) return setError('Escribí el motivo')
    setGuardando(true)
    try {
      let autorizadoPor: { id: string; nombre: string } | null = null
      if (necesitaPin) {
        autorizadoPor = await solicitarAutorizacion(
          `Retirar ${formatARS(cts)} de la caja: ${motivo.trim()}.`,
        )
        if (!autorizadoPor) return
      }
      await registrarMovimientoCaja(db, actor, {
        tipo,
        monto: cts,
        motivo,
        autorizadoPor: autorizadoPor?.id ?? null,
      })
      void queryClient.invalidateQueries({ queryKey: ['pendientes-sync'] })
      toast.success(`${tipo === 'retiro' ? 'Retiro' : 'Ingreso'} de ${formatARS(cts)} registrado`)
      onCerrar()
      void imprimirMovimiento(actor.cajaId, {
        tipo,
        monto: cts,
        motivo: motivo.trim(),
        empleado: perfil?.nombre ?? '',
        autorizadoPor: autorizadoPor?.nombre ?? null,
        turnoNumero: turno.numero,
        fecha: new Date().toISOString(),
      }).then((r) => !r.ok && avisarErrorImpresion(r))
    } catch (e) {
      setError(mensajeError(e))
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !guardando && onCerrar()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Retiro o ingreso de efectivo</DialogTitle>
          <DialogDescription>
            Queda en tu turno con el motivo.
            {necesitaPin && ' El retiro necesita el PIN de un encargado.'}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            void guardar()
          }}
        >
          <div role="radiogroup" aria-label="Tipo" className="grid grid-cols-2 gap-2">
            {(['retiro', 'ingreso'] as const).map((t) => (
              <Button
                key={t}
                type="button"
                role="radio"
                aria-checked={tipo === t}
                variant={tipo === t ? 'default' : 'outline'}
                onClick={() => {
                  setTipo(t)
                  setError(null)
                }}
              >
                {t === 'retiro' ? 'Retiro (R)' : 'Ingreso (I)'}
              </Button>
            ))}
          </div>
          <div className="space-y-1">
            <label htmlFor="mov-monto" className="text-sm font-medium">
              Monto
            </label>
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground">$</span>
              <Input
                id="mov-monto"
                autoFocus
                inputMode="decimal"
                className="h-12 text-2xl tabular-nums"
                value={monto}
                onKeyDown={(e) => {
                  // R / I switch the type without leaving the amount.
                  if (e.key === 'r' || e.key === 'R') setTipo('retiro')
                  else if (e.key === 'i' || e.key === 'I') setTipo('ingreso')
                  else return
                  e.preventDefault()
                }}
                onChange={(e) => {
                  setMonto(e.target.value)
                  setError(null)
                }}
              />
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor="mov-motivo" className="text-sm font-medium">
              Motivo
            </label>
            <Input
              id="mov-motivo"
              placeholder={tipo === 'retiro' ? 'Ej.: pago a proveedor' : 'Ej.: cambio'}
              value={motivo}
              onChange={(e) => {
                setMotivo(e.target.value)
                setError(null)
              }}
            />
          </div>
          <p className={cn('min-h-5 text-sm text-destructive')} role="alert">
            {error}
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCerrar} disabled={guardando}>
              Cancelar (Esc)
            </Button>
            <Button type="submit" disabled={guardando}>
              Registrar (Enter)
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
