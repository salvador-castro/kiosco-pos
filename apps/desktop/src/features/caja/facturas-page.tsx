import {
  formatARS,
  NOMBRE_COMPROBANTE,
  numeroComprobante,
  type TipoComprobante,
} from '@kiosco/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { EstadoVacio, Pagina } from '@/components/pagina'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { db } from '@/db/client'
import { ventasConFactura, type VentaConFactura } from '@/db/repos/fiscal'
import { registrarReimpresion } from '@/db/repos/ventas'
import { turnoAbierto } from '@/db/repos/turnos'
import { AnularVentaDialog } from '@/features/caja/anular-venta-dialog'
import { useActor } from '@/hooks/use-actor'
import {
  avisarErrorImpresion,
  imprimirComprobante,
  imprimirVenta,
  pedirComprobantes,
} from '@/impresion/servicio'
import { mensajeError } from '@/lib/errores'

const fecha = (iso: string) =>
  new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso))

function EstadoFactura({ v }: { v: VentaConFactura }) {
  if (!v.seFactura) return <span className="text-muted-foreground">Sin factura (ticket)</span>
  const f = v.factura
  if (!f) return <Badge variant="outline">Sin enviar al servidor</Badge>
  if (f.estado === 'autorizado' && f.numero !== null) {
    return (
      <span>
        {NOMBRE_COMPROBANTE[f.tipo as TipoComprobante]} {numeroComprobante(f.puntoVenta, f.numero)}
        {f.ambiente !== 'produccion' && (
          <Badge variant="outline" className="ml-2">
            Prueba
          </Badge>
        )}
        {v.notaCredito && (
          <span className="block text-xs text-muted-foreground">
            {v.notaCredito.estado === 'autorizado' && v.notaCredito.numero !== null
              ? `Anulada con ${NOMBRE_COMPROBANTE[v.notaCredito.tipo as TipoComprobante]} ${numeroComprobante(v.notaCredito.puntoVenta, v.notaCredito.numero)}`
              : 'Nota de crédito pendiente'}
          </span>
        )}
      </span>
    )
  }
  if (f.estado === 'rechazado') {
    return (
      <span>
        <Badge variant="destructive">Rechazada</Badge>
        {f.observaciones && (
          <span className="block max-w-80 text-xs text-muted-foreground">{f.observaciones}</span>
        )}
      </span>
    )
  }
  return <Badge variant="outline">Esperando a ARCA</Badge>
}

/**
 * This caja's recent sales and their invoices: reprint (audited) or ask for an invoice
 * that's still pending.
 */
export function FacturasPage() {
  const actor = useActor()
  const queryClient = useQueryClient()
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [anular, setAnular] = useState<VentaConFactura | null>(null)
  const lista = useQuery({
    queryKey: ['impresiones-fiscales', 'ventas', actor.cajaId],
    queryFn: () => ventasConFactura(db, actor.cajaId),
    refetchInterval: 15_000,
  })
  const turno = useQuery({
    queryKey: ['turno', actor.cajaId],
    queryFn: () => turnoAbierto(db, actor.cajaId),
  })

  const reimprimir = async (v: VentaConFactura) => {
    setOcupado(v.id)
    try {
      await registrarReimpresion(db, actor, v)
      const r =
        v.notaCredito?.estado === 'autorizado'
          ? await imprimirComprobante(v.id, 'nota_credito', { reimpresion: true })
          : await imprimirVenta(v.id, { reimpresion: true })
      if (!r.ok) avisarErrorImpresion(r)
    } catch (e) {
      toast.error(mensajeError(e))
    } finally {
      setOcupado(null)
    }
  }

  const pedir = async (v: VentaConFactura) => {
    setOcupado(v.id)
    try {
      await pedirComprobantes(v.id)
      toast.info('Pedido enviado')
    } catch (e) {
      toast.error(mensajeError(e))
    } finally {
      setOcupado(null)
      void queryClient.invalidateQueries({ queryKey: ['impresiones-fiscales'] })
    }
  }

  return (
    <Pagina
      titulo="Facturas"
      descripcion="Últimas ventas de esta caja y su factura. Las que se hicieron sin internet se facturan solas cuando vuelve la conexión."
    >
      {lista.isError ? (
        <EstadoVacio>No se pudieron cargar las ventas: {mensajeError(lista.error)}</EstadoVacio>
      ) : lista.data?.length === 0 ? (
        <EstadoVacio>Todavía no hay ventas en esta caja.</EstadoVacio>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Venta</TableHead>
              <TableHead>Fecha</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead>Factura</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {lista.data?.map((v) => {
              const pendiente =
                v.seFactura &&
                (!v.factura ||
                  v.factura.estado === 'pendiente' ||
                  v.factura.estado === 'en_proceso')
              const sePuedeAnular =
                v.estado === 'completada' &&
                !v.tieneVale &&
                !!turno.data &&
                v.turnoId === turno.data.id
              return (
                <TableRow key={v.id}>
                  <TableCell>
                    #{v.numero}
                    {v.estado !== 'completada' && (
                      <span className="ml-2 text-xs text-muted-foreground">({v.estado})</span>
                    )}
                  </TableCell>
                  <TableCell>{fecha(v.fecha)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatARS(v.total)}</TableCell>
                  <TableCell>
                    <EstadoFactura v={v} />
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {pendiente && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={ocupado === v.id}
                        onClick={() => void pedir(v)}
                      >
                        Pedir ahora
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={ocupado === v.id}
                      onClick={() => void reimprimir(v)}
                    >
                      Reimprimir
                    </Button>
                    {sePuedeAnular && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        disabled={ocupado === v.id}
                        onClick={() => setAnular(v)}
                      >
                        Anular
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      )}
      {anular && (
        <AnularVentaDialog
          venta={anular}
          seFactura={anular.seFactura}
          onCerrar={() => setAnular(null)}
        />
      )}
    </Pagina>
  )
}
