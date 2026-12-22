import {
  formatARS,
  formatPesosInput,
  MEDIO_PAGO_LABEL,
  MEDIOS_NO_EFECTIVO,
  montoRetiroCierre,
  parsePesos,
  validarEfectivoDejado,
  type MedioNoEfectivo,
} from '@kiosco/shared'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Confirmar } from '@/components/confirmar'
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
import {
  cerrarTurno,
  resumenTurno,
  type ResultadoCierre,
  type TurnoAbierto,
} from '@/db/repos/turnos'
import { useActor } from '@/hooks/use-actor'
import {
  avisarErrorImpresion,
  imprimirZTurno,
  lineasZTurno,
  mostrarVistaPrevia,
  vistaLineas,
} from '@/impresion/servicio'
import { mensajeError } from '@/lib/errores'
import { cn } from '@/lib/utils'
import { useSesion } from '@/stores/sesion'

/** Credit card is no longer offered (22/12); an old one, not declared, counts as expected. */
const MEDIOS_A_DECLARAR = MEDIOS_NO_EFECTIVO.filter((m) => m !== 'credito')

const vacio = (t: string) => t.trim() === ''

/**
 * Closing a shift with a BLIND count: the user declares what they counted without seeing
 * the expected amounts. Before confirming they can recount; once confirmed, the count is
 * saved and the differences are shown, and it can't be edited anymore.
 */
export function CierreTurnoDialog({
  turno,
  autorizadoPor = null,
  onCerrar,
}: {
  turno: TurnoAbierto
  /** Forced close by a cajero: who authorized it with their PIN. */
  autorizadoPor?: string | null
  onCerrar(): void
}) {
  const actor = useActor()
  const queryClient = useQueryClient()
  const bloquear = useSesion((s) => s.bloquear)
  const forzado = turno.perfilId !== actor.perfilId

  const [efectivo, setEfectivo] = useState('')
  const [otros, setOtros] = useState<Record<MedioNoEfectivo, string>>({
    debito: '',
    credito: '',
    qr_mp: '',
    transferencia: '',
  })
  const [queda, setQueda] = useState(formatPesosInput(turno.montoInicial))
  const [error, setError] = useState<string | null>(null)
  const [confirmando, setConfirmando] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [resultado, setResultado] = useState<ResultadoCierre | null>(null)

  const efectivoCts = vacio(efectivo) ? null : parsePesos(efectivo)
  const quedaCts = vacio(queda) ? 0 : parsePesos(queda)
  const retiro =
    efectivoCts !== null && quedaCts !== null ? montoRetiroCierre(efectivoCts, quedaCts) : null

  /** Validates the form; returns the request or shows the error. */
  const armar = () => {
    if (efectivoCts === null) {
      setError(vacio(efectivo) ? 'Contá el efectivo: es obligatorio' : 'Efectivo inválido')
      return null
    }
    const declarados: Partial<Record<MedioNoEfectivo, number | null>> = {}
    for (const m of MEDIOS_NO_EFECTIVO) {
      if (vacio(otros[m])) continue
      const v = parsePesos(otros[m])
      if (v === null) {
        setError(`${MEDIO_PAGO_LABEL[m]}: importe inválido`)
        return null
      }
      declarados[m] = v
    }
    if (quedaCts === null) {
      setError('"Queda en caja": importe inválido')
      return null
    }
    const errorQueda = validarEfectivoDejado(quedaCts, efectivoCts)
    if (errorQueda) {
      setError(errorQueda)
      return null
    }
    return {
      turnoId: turno.id,
      declaracion: { efectivo: efectivoCts, otros: declarados },
      efectivoDejado: quedaCts,
      autorizadoPor,
    }
  }

  const cerrar = async () => {
    const pedido = armar()
    setConfirmando(false)
    if (!pedido) return
    setGuardando(true)
    try {
      const r = await cerrarTurno(db, actor, pedido)
      // The open-shift query is refreshed on "Terminar": refreshing it now would unmount
      // this dialog (the cash screen switches to the opening) before showing the result.
      setResultado(r)
      void imprimirZTurno(actor.cajaId, r.turnoId).then((p) => !p.ok && avisarErrorImpresion(p))
    } catch (e) {
      setError(mensajeError(e))
    } finally {
      setGuardando(false)
    }
  }

  const verZ = async (turnoId: string) => {
    try {
      const resumen = await resumenTurno(db, turnoId)
      mostrarVistaPrevia({
        ...(await vistaLineas((ancho) => lineasZTurno(actor.cajaId, resumen, ancho))),
        titulo: `Cierre del turno #${resumen.turno.numero}`,
      })
    } catch (e) {
      toast.error(mensajeError(e))
    }
  }

  const terminar = () => {
    void queryClient.invalidateQueries({ queryKey: ['turno'] })
    void queryClient.invalidateQueries({ queryKey: ['turno-sugerido'] })
    void queryClient.invalidateQueries({ queryKey: ['reportes'] })
    onCerrar()
    // The owner closed their own shift: back to the login for the next person.
    if (!forzado) bloquear()
  }

  if (resultado) {
    const d = resultado.arqueo.diferencia
    return (
      <Dialog open onOpenChange={() => undefined}>
        <DialogContent className="sm:max-w-lg" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Turno #{turno.numero} cerrado</DialogTitle>
            <DialogDescription>
              El arqueo quedó registrado y ya no se puede modificar.
              {resultado.forzado && ` Cierre forzado del turno de ${turno.abiertoPor}.`}
            </DialogDescription>
          </DialogHeader>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1 font-medium">Medio</th>
                <th className="py-1 text-right font-medium">Calculado</th>
                <th className="py-1 text-right font-medium">Declarado</th>
                <th className="py-1 text-right font-medium">Diferencia</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {resultado.arqueo.lineas.map((l) => (
                <tr key={l.medio} className="border-t">
                  <td className="py-1.5">{MEDIO_PAGO_LABEL[l.medio]}</td>
                  <td className="py-1.5 text-right">{formatARS(l.calculado)}</td>
                  <td className="py-1.5 text-right">
                    {l.contado ? (
                      formatARS(l.declarado)
                    ) : (
                      <span className="text-muted-foreground">no declarado</span>
                    )}
                  </td>
                  <td
                    className={cn(
                      'py-1.5 text-right',
                      l.diferencia < 0 && 'text-destructive',
                      l.diferencia > 0 && 'text-amber-600',
                    )}
                  >
                    {l.contado ? formatARS(l.diferencia) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="space-y-1 rounded-md bg-muted p-3 text-sm">
            <p
              className={cn(
                'text-base font-semibold',
                d < 0 && 'text-destructive',
                d > 0 && 'text-amber-600',
              )}
            >
              {d === 0 ? 'Sin diferencias' : `Diferencia total: ${formatARS(d)}`}
            </p>
            <p>Queda en caja: {formatARS(quedaCts ?? 0)}</p>
            <p>Se retira al cierre: {formatARS(resultado.retiroCierre)}</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => void verZ(resultado.turnoId)}>
              Ver Z
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                void imprimirZTurno(actor.cajaId, resultado.turnoId).then(
                  (p) => !p.ok && avisarErrorImpresion(p),
                )
              }
            >
              Reimprimir Z
            </Button>
            <Button autoFocus onClick={terminar}>
              {forzado ? 'Listo' : 'Terminar (vuelve al login)'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && !guardando && onCerrar()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Cerrar turno #{turno.numero}
              {forzado && ` de ${turno.abiertoPor}`}
            </DialogTitle>
            <DialogDescription>
              Contá la caja y escribí lo que hay. Las diferencias se muestran después de confirmar;
              antes podés recontar.
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (armar()) setConfirmando(true)
            }}
          >
            <CampoMonto
              id="cierre-efectivo"
              label="Efectivo contado"
              obligatorio
              autoFocus
              value={efectivo}
              onChange={(v) => {
                setEfectivo(v)
                setError(null)
              }}
            />
            <fieldset className="space-y-2 rounded-md border p-3">
              <legend className="px-1 text-xs text-muted-foreground">
                Otros medios (opcional: el cierre del posnet, QR, etc.)
              </legend>
              {MEDIOS_A_DECLARAR.map((m) => (
                <CampoMonto
                  key={m}
                  id={`cierre-${m}`}
                  label={MEDIO_PAGO_LABEL[m]}
                  compacto
                  value={otros[m]}
                  onChange={(v) => {
                    setOtros((o) => ({ ...o, [m]: v }))
                    setError(null)
                  }}
                />
              ))}
            </fieldset>
            <CampoMonto
              id="cierre-queda"
              label="Queda en caja para el próximo turno"
              value={queda}
              onChange={(v) => {
                setQueda(v)
                setError(null)
              }}
            />
            <p className="text-sm text-muted-foreground">
              Se retira al cierre: {retiro === null ? '—' : formatARS(retiro)}
            </p>
            <p className="min-h-5 text-sm text-destructive" role="alert">
              {error}
            </p>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onCerrar} disabled={guardando}>
                Volver (Esc)
              </Button>
              <Button type="submit" disabled={guardando}>
                Confirmar arqueo (Enter)
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Confirmar
        abierto={confirmando}
        titulo="¿Confirmás el arqueo?"
        descripcion={`Efectivo contado: ${formatARS(efectivoCts ?? 0)}. Queda en caja: ${formatARS(quedaCts ?? 0)}. Una vez confirmado no se puede modificar.`}
        accion="Confirmar y cerrar turno"
        onConfirmar={() => void cerrar()}
        onCerrar={() => setConfirmando(false)}
      />
    </>
  )
}

function CampoMonto({
  id,
  label,
  value,
  onChange,
  obligatorio = false,
  compacto = false,
  autoFocus = false,
}: {
  id: string
  label: string
  value: string
  onChange(v: string): void
  obligatorio?: boolean
  compacto?: boolean
  autoFocus?: boolean
}) {
  return (
    <div className={cn(compacto ? 'flex items-center justify-between gap-3' : 'space-y-1')}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
        {obligatorio && <span className="text-destructive"> *</span>}
      </label>
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground">$</span>
        <Input
          id={id}
          autoFocus={autoFocus}
          inputMode="decimal"
          placeholder={compacto ? 'no declarado' : '0'}
          className={cn('tabular-nums', compacto ? 'h-9 w-40' : 'h-11 text-xl')}
          value={value}
          onFocus={(e) => e.target.select()}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    </div>
  )
}
