import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Receipt } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { db } from '@/db/client'
import { impresionesEnEspera, impresionesListas } from '@/db/repos/fiscal'
import { avisarErrorImpresion, imprimirComprobante } from '@/impresion/servicio'
import { mensajeError } from '@/lib/errores'
import { toast } from 'sonner'
import { useCarrito } from '@/stores/carrito'

/**
 * Invoices that didn't come out with their sale (ARCA took a few seconds, or no connection):
 * once ARCA authorizes them they come down with the sync and the caja prints them **by
 * itself**, as long as no sale is in progress. If the print fails, auto-printing pauses and a
 * button appears to retry by hand.
 */
export function FacturasPendientes() {
  const queryClient = useQueryClient()
  const listas = useQuery({
    queryKey: ['impresiones-fiscales', 'listas'],
    queryFn: () => impresionesListas(db),
    refetchInterval: 4_000,
  })
  const enEspera = useQuery({
    queryKey: ['impresiones-fiscales', 'espera'],
    queryFn: () => impresionesEnEspera(db),
    refetchInterval: 15_000,
  })
  const vacio = useCarrito((s) => s.carrito.items.length === 0)
  const [imprimiendo, setImprimiendo] = useState(false)
  // Auto-printing stops after a print error (e.g. printer off) until retried by hand.
  const [pausado, setPausado] = useState(false)
  const enCurso = useRef(false)

  const imprimirTodas = useCallback(async () => {
    if (enCurso.current) return
    enCurso.current = true
    setImprimiendo(true)
    let impresas = 0
    let huboError = false
    try {
      for (const p of listas.data ?? []) {
        const r = await imprimirComprobante(p.ventaId, p.clase)
        if (!r.ok) {
          huboError = true
          // Clearing the pause makes the effect auto-retry (no self-reference here).
          avisarErrorImpresion(r, () => setPausado(false))
          break
        }
        impresas++
      }
      if (impresas)
        toast.success(impresas === 1 ? 'Factura impresa' : `${impresas} facturas impresas`)
    } catch (e) {
      huboError = true
      toast.error(mensajeError(e))
    } finally {
      enCurso.current = false
      setImprimiendo(false)
      if (huboError) setPausado(true)
      void queryClient.invalidateQueries({ queryKey: ['impresiones-fiscales'] })
    }
  }, [listas.data, queryClient])

  // Print authorized invoices on their own, as soon as they're ready and no sale is going on.
  useEffect(() => {
    if ((listas.data?.length ?? 0) > 0 && vacio && !pausado && !enCurso.current) {
      void imprimirTodas()
    }
  }, [listas.data, vacio, pausado, imprimirTodas])

  const n = listas.data?.length ?? 0
  const esperando = enEspera.data ?? 0
  if (!n && !esperando && !imprimiendo) return null

  // Pending a retry after an error: offer to print by hand.
  if (pausado && n > 0 && !imprimiendo) {
    return (
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setPausado(false)
          void imprimirTodas()
        }}
      >
        <Receipt /> {n === 1 ? 'Imprimir la factura' : `Imprimir ${n} facturas`}
      </Button>
    )
  }

  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      <Receipt className="size-3.5" />
      {imprimiendo
        ? 'Imprimiendo factura…'
        : esperando
          ? esperando === 1
            ? '1 factura esperando a ARCA'
            : `${esperando} facturas esperando a ARCA`
          : n === 1
            ? '1 factura por imprimir'
            : `${n} facturas por imprimir`}
    </span>
  )
}
