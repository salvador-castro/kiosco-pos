import { formatARS } from '@kiosco/shared'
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
import { anularVenta } from '@/db/repos/ventas'
import { solicitarAutorizacion } from '@/features/autorizacion/solicitud'
import { useActor } from '@/hooks/use-actor'
import { avisarErrorImpresion, imprimirComprobante, pedirComprobantes } from '@/impresion/servicio'
import { mensajeError } from '@/lib/errores'

/**
 * Voids a completed sale: reason + an encargado PIN. The sale's cash drops out of the
 * shift's expected total on its own, so the cashier just returns that cash; card and
 * transfer refunds go outside the system. If the sale is invoiced, it asks the server for
 * the credit note and prints it (when online).
 */
export function AnularVentaDialog({
  venta,
  seFactura,
  onCerrar,
}: {
  venta: { id: string; numero: number; total: number }
  seFactura: boolean
  onCerrar(): void
}) {
  const actor = useActor()
  const queryClient = useQueryClient()
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const anular = async () => {
    if (motivo.trim().length < 3) return setError('Escribí el motivo')
    setOcupado(true)
    try {
      const autoriza = await solicitarAutorizacion(
        `Anular la venta #${venta.numero} (${formatARS(venta.total)}): ${motivo.trim()}.`,
      )
      if (!autoriza) return
      await anularVenta(db, actor, { ventaId: venta.id, motivo, autorizadoPor: autoriza.id })
      void queryClient.invalidateQueries({ queryKey: ['impresiones-fiscales'] })
      void queryClient.invalidateQueries({ queryKey: ['estado-cola'] })
      toast.success(
        `Venta #${venta.numero} anulada. Devolvé ${formatARS(venta.total)} en efectivo.`,
      )
      onCerrar()
      if (seFactura) {
        try {
          await pedirComprobantes(venta.id)
          const r = await imprimirComprobante(venta.id, 'nota_credito')
          if (!r.ok) avisarErrorImpresion(r)
        } catch {
          toast.info('La nota de crédito se emitirá cuando vuelva la conexión (quedó en cola).')
        }
      }
    } catch (e) {
      setError(mensajeError(e))
    } finally {
      setOcupado(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !ocupado && onCerrar()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Anular la venta #{venta.numero}</DialogTitle>
          <DialogDescription>
            Devuelve el stock y necesita el PIN de un encargado. El efectivo de esta venta deja de
            contar en el turno, así que devolvé {formatARS(venta.total)} de la caja. Tarjeta y
            transferencia se devuelven aparte.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void anular()
          }}
        >
          <Input
            autoFocus
            placeholder="Motivo de la anulación"
            value={motivo}
            onChange={(e) => {
              setMotivo(e.target.value)
              setError(null)
            }}
          />
          {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="mt-4">
            <Button type="button" variant="ghost" onClick={onCerrar} disabled={ocupado}>
              Cancelar
            </Button>
            <Button type="submit" variant="destructive" disabled={ocupado}>
              Anular con PIN
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
