import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Receipt } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Confirmar } from '@/components/confirmar'
import { Button } from '@/components/ui/button'
import { db } from '@/db/client'
import { impresionesEnEspera, impresionesListas, marcarImpresa } from '@/db/repos/fiscal'
import { avisarErrorImpresion, imprimirComprobante } from '@/impresion/servicio'
import { mensajeError } from '@/lib/errores'
import { useCarrito } from '@/stores/carrito'

/** "Later" hides the automatic prompt this long (the header button stays). */
const POSPONER_MS = 10 * 60_000

/**
 * Invoices that didn't come out with their sale (no connection, ARCA slow): once ARCA
 * authorizes them they come down with the sync, and the caja offers to print them. The
 * prompt opens by itself only with the cart empty, so it never interrupts a sale.
 */
export function FacturasPendientes() {
  const queryClient = useQueryClient()
  const listas = useQuery({
    queryKey: ['impresiones-fiscales', 'listas'],
    queryFn: () => impresionesListas(db),
    refetchInterval: 15_000,
  })
  const enEspera = useQuery({
    queryKey: ['impresiones-fiscales', 'espera'],
    queryFn: () => impresionesEnEspera(db),
    refetchInterval: 30_000,
  })
  const vacio = useCarrito((s) => s.carrito.items.length === 0)
  const [abierto, setAbierto] = useState(false)
  const [imprimiendo, setImprimiendo] = useState(false)
  const pospuestoHasta = useRef(0)
  const vistas = useRef(0)

  const n = listas.data?.length ?? 0
  useEffect(() => {
    // Opens again only when more are ready than when it was last dismissed.
    if (n > vistas.current && vacio && Date.now() >= pospuestoHasta.current) {
      setAbierto(true)
    }
  }, [n, vacio])

  const refrescar = () => queryClient.invalidateQueries({ queryKey: ['impresiones-fiscales'] })

  const imprimirTodas = async () => {
    setAbierto(false)
    setImprimiendo(true)
    let impresas = 0
    try {
      for (const p of listas.data ?? []) {
        const r = await imprimirComprobante(p.ventaId, p.clase)
        if (!r.ok) {
          avisarErrorImpresion(r)
          break
        }
        impresas++
      }
      if (impresas)
        toast.success(impresas === 1 ? 'Factura impresa' : `${impresas} facturas impresas`)
    } catch (e) {
      toast.error(mensajeError(e))
    } finally {
      setImprimiendo(false)
      vistas.current = 0
      void refrescar()
    }
  }

  const descartar = async () => {
    setAbierto(false)
    try {
      for (const p of listas.data ?? []) await marcarImpresa(db, p.ventaId, p.clase)
    } catch (e) {
      toast.error(mensajeError(e))
    }
    vistas.current = 0
    void refrescar()
  }

  const esperando = enEspera.data ?? 0
  if (!n && !esperando) return null
  return (
    <>
      {n > 0 ? (
        <Button size="sm" variant="outline" disabled={imprimiendo} onClick={() => setAbierto(true)}>
          <Receipt /> {n === 1 ? '1 factura por imprimir' : `${n} facturas por imprimir`}
        </Button>
      ) : (
        <span
          className="flex items-center gap-1 text-xs text-muted-foreground"
          title="Se imprimen cuando ARCA las autorice"
        >
          <Receipt className="size-3.5" />
          {esperando === 1
            ? '1 factura esperando a ARCA'
            : `${esperando} facturas esperando a ARCA`}
        </span>
      )}
      <Confirmar
        abierto={abierto}
        titulo={
          n === 1
            ? '¿Imprimir la factura que no salió?'
            : `¿Imprimir las ${n} facturas que no salieron?`
        }
        descripcion={
          <>
            {(listas.data ?? [])
              .slice(0, 8)
              .map(
                (p) =>
                  `Venta #${p.numeroVenta}${p.clase === 'nota_credito' ? ' (nota de crédito)' : ''}`,
              )
              .join(' · ')}
            {n > 8 && ` y ${n - 8} más`}
            <span className="mt-2 block">
              Ya las autorizó ARCA. Si el cliente ya no está, se pueden reimprimir después desde
              Facturas.
            </span>
            <Button
              variant="link"
              size="sm"
              className="mt-1 h-auto p-0"
              onClick={() => void descartar()}
            >
              No imprimirlas
            </Button>
          </>
        }
        accion="Imprimir (Enter)"
        cancelar="Más tarde (Esc)"
        onConfirmar={() => void imprimirTodas()}
        onCerrar={() => {
          setAbierto(false)
          vistas.current = n
          pospuestoHasta.current = Date.now() + POSPONER_MS
        }}
      />
    </>
  )
}
