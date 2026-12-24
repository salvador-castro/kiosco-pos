import { formatCantidad, parseCantidad, TIPO_MOVIMIENTO_STOCK_LABEL } from '@kiosco/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { EstadoVacio, Pagina } from '@/components/pagina'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { db } from '@/db/client'
import { obtenerProducto } from '@/db/repos/productos'
import { historialStock, registrarAjusteStock } from '@/db/repos/stock'
import { useActor } from '@/hooks/use-actor'
import { mensajeError } from '@/lib/errores'
import { cn } from '@/lib/utils'

const fecha = (iso: string) =>
  new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso))

type Tipo = 'entra' | 'sale' | 'merma'
const TIPOS: { id: Tipo; label: string; ayuda: string }[] = [
  { id: 'entra', label: 'Sumar', ayuda: 'Un conteo encontró más de lo que dice el sistema' },
  { id: 'sale', label: 'Restar', ayuda: 'Un conteo encontró menos de lo que dice el sistema' },
  { id: 'merma', label: 'Merma', ayuda: 'Se rompió, venció o se consumió' },
]

/** A product's stock in this sede: adjust it (count, losses) and see every movement. */
export function StockProductoPage() {
  const { id = '' } = useParams()
  const actor = useActor()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const producto = useQuery({
    queryKey: ['producto', id, actor.sedeId],
    queryFn: () => obtenerProducto(db, id, actor.sedeId),
  })
  const historial = useQuery({
    queryKey: ['stock', id, actor.sedeId],
    queryFn: () => historialStock(db, id, actor.sedeId),
  })
  const [tipo, setTipo] = useState<Tipo>('sale')
  const [cantidad, setCantidad] = useState('')
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  if (producto.isPending) return null
  const p = producto.data
  if (!p) {
    return (
      <Pagina titulo="Stock">
        <EstadoVacio>El producto no existe o fue borrado.</EstadoVacio>
      </Pagina>
    )
  }

  const guardar = async () => {
    const c = parseCantidad(cantidad, p.unidadVenta)
    if (c === null) return setError('Cantidad inválida')
    if (!motivo.trim()) return setError('Ingresá el motivo')
    setGuardando(true)
    try {
      await registrarAjusteStock(
        db,
        actor,
        tipo === 'merma'
          ? { tipo: 'merma', productoId: id, cantidad: c, motivo }
          : { tipo: 'ajuste', productoId: id, cantidad: tipo === 'entra' ? c : -c, motivo },
      )
      toast.success('Stock actualizado')
      setCantidad('')
      setMotivo('')
      void queryClient.invalidateQueries({ queryKey: ['stock', id] })
      void queryClient.invalidateQueries({ queryKey: ['producto', id] })
      void queryClient.invalidateQueries({ queryKey: ['productos'] })
      void queryClient.invalidateQueries({ queryKey: ['estado-cola'] })
    } catch (e) {
      setError(mensajeError(e))
    } finally {
      setGuardando(false)
    }
  }

  const stock = historial.data?.stock ?? p.stock
  return (
    <Pagina
      titulo={`Stock de ${p.nombre}`}
      descripcion={
        p.controlaStock
          ? `En esta sede: ${formatCantidad(stock, p.unidadVenta)}`
          : 'Este producto no controla stock: las ventas no lo descuentan.'
      }
      acciones={
        <Button variant="ghost" onClick={() => void navigate(`/productos/${id}`)}>
          <ArrowLeft /> Volver
        </Button>
      }
    >
      <form
        noValidate
        className="space-y-3 rounded-lg border p-4"
        onSubmit={(e) => {
          e.preventDefault()
          void guardar()
        }}
      >
        <h3 className="font-medium">Ajustar</h3>
        <div role="radiogroup" aria-label="Tipo de ajuste" className="flex flex-wrap gap-2">
          {TIPOS.map((t) => (
            <Button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={tipo === t.id}
              variant={tipo === t.id ? 'default' : 'outline'}
              onClick={() => setTipo(t.id)}
              title={t.ayuda}
            >
              {t.label}
            </Button>
          ))}
          <span className="self-center text-sm text-muted-foreground">
            {TIPOS.find((t) => t.id === tipo)?.ayuda}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Input
            aria-label="Cantidad"
            inputMode="decimal"
            className="w-32"
            placeholder={p.unidadVenta === 'kg' ? 'Kg' : 'Cantidad'}
            value={cantidad}
            onChange={(e) => {
              setCantidad(e.target.value)
              setError(null)
            }}
          />
          <Input
            aria-label="Motivo"
            className="flex-1"
            placeholder="Motivo (ej.: conteo del lunes, vencidos)"
            value={motivo}
            onChange={(e) => {
              setMotivo(e.target.value)
              setError(null)
            }}
          />
          <Button type="submit" disabled={guardando}>
            Guardar
          </Button>
        </div>
        <p className="min-h-5 text-sm text-destructive" role="alert">
          {error}
        </p>
      </form>

      <h3 className="font-medium">Movimientos</h3>
      {historial.isError ? (
        <EstadoVacio>No se pudo cargar el historial: {mensajeError(historial.error)}</EstadoVacio>
      ) : historial.data?.movimientos.length === 0 ? (
        <EstadoVacio>Sin movimientos en esta sede.</EstadoVacio>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Fecha</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Motivo</TableHead>
                <TableHead>Usuario</TableHead>
                <TableHead className="text-right">Cantidad</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {historial.data?.movimientos.map((m) => (
                <TableRow key={m.id}>
                  <TableCell>{fecha(m.createdAt)}</TableCell>
                  <TableCell>{TIPO_MOVIMIENTO_STOCK_LABEL[m.tipo]}</TableCell>
                  <TableCell>{m.motivo ?? '—'}</TableCell>
                  <TableCell>{m.perfil ?? '—'}</TableCell>
                  <TableCell
                    className={cn(
                      'text-right tabular-nums',
                      m.cantidad < 0
                        ? 'text-destructive'
                        : 'text-emerald-700 dark:text-emerald-400',
                    )}
                  >
                    {m.cantidad > 0 ? '+' : ''}
                    {formatCantidad(m.cantidad, p.unidadVenta)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Pagina>
  )
}
