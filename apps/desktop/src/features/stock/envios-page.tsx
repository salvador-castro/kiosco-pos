import { formatCantidad, parseCantidad } from '@kiosco/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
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
import { enviosPendientes, recibirEnvio, type EnvioPendiente } from '@/db/repos/stock'
import { useActor } from '@/hooks/use-actor'
import { mensajeError } from '@/lib/errores'
import { cn } from '@/lib/utils'

const fecha = (iso: string) =>
  new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso))

/** "0" = nothing arrived; anything else goes through parseCantidad. */
const leer = (txt: string, unidad: 'unidad' | 'kg') =>
  /^\s*0+([.,]0*)?\s*$/.test(txt) ? 0 : parseCantidad(txt, unidad)

/**
 * Envíos sent from the panel to this sede. The stock enters only when someone counts what
 * arrived and confirms it here.
 */
export function EnviosPage() {
  const actor = useActor()
  const lista = useQuery({
    queryKey: ['envios', actor.sedeId],
    queryFn: () => enviosPendientes(db, actor.sedeId),
  })
  return (
    <Pagina
      titulo="Envíos"
      descripcion="Mercadería que mandaron a esta sede. Contá lo que llegó y confirmalo: recién ahí entra al stock."
    >
      {lista.isError ? (
        <EstadoVacio>No se pudieron cargar los envíos: {mensajeError(lista.error)}</EstadoVacio>
      ) : lista.data?.length === 0 ? (
        <EstadoVacio>No hay envíos pendientes de recibir.</EstadoVacio>
      ) : (
        <div className="space-y-6">
          {lista.data?.map((e) => (
            <Recepcion key={e.id} envio={e} />
          ))}
        </div>
      )}
    </Pagina>
  )
}

function Recepcion({ envio }: { envio: EnvioPendiente }) {
  const actor = useActor()
  const queryClient = useQueryClient()
  const [contado, setContado] = useState<Record<string, string>>({})
  const [notas, setNotas] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  const filas = envio.items.map((i) => {
    const txt = contado[i.productoId]
    const valor = txt === undefined || txt.trim() === '' ? i.cantidad : leer(txt, i.unidadVenta)
    return { ...i, txt, valor }
  })
  const diferencias = filas.filter((f) => f.valor !== null && f.valor !== f.cantidad).length

  const confirmar = async () => {
    const mal = filas.find((f) => f.valor === null)
    if (mal) return setError(`Cantidad inválida en ${mal.nombre}`)
    setGuardando(true)
    try {
      await recibirEnvio(db, actor, {
        envioId: envio.id,
        recibido: filas.map((f) => ({ productoId: f.productoId, cantidad: f.valor ?? 0 })),
        notas: notas.trim() || null,
      })
      toast.success(`Envío ${envio.numero} recibido: el stock ya está cargado`)
      void queryClient.invalidateQueries({ queryKey: ['envios'] })
      void queryClient.invalidateQueries({ queryKey: ['productos'] })
      void queryClient.invalidateQueries({ queryKey: ['estado-cola'] })
    } catch (e) {
      setError(mensajeError(e))
    } finally {
      setGuardando(false)
    }
  }

  return (
    <section className="rounded-lg border p-4">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-base font-semibold">Envío {envio.numero}</h2>
        <span className="text-sm text-muted-foreground">
          {fecha(envio.createdAt)}
          {envio.notas && ` · ${envio.notas}`}
        </span>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Producto</TableHead>
            <TableHead className="text-right">Enviado</TableHead>
            <TableHead className="w-40 text-right">Llegó</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {filas.map((f) => (
            <TableRow key={f.productoId}>
              <TableCell>{f.nombre}</TableCell>
              <TableCell className="text-right tabular-nums">
                {formatCantidad(f.cantidad, f.unidadVenta)}
              </TableCell>
              <TableCell className="text-right">
                <Input
                  aria-label={`Llegó de ${f.nombre}`}
                  inputMode="decimal"
                  className={cn(
                    'ml-auto w-28 text-right tabular-nums',
                    f.valor !== f.cantidad && 'border-destructive',
                  )}
                  placeholder={formatCantidad(f.cantidad, f.unidadVenta).replace(' kg', '')}
                  value={f.txt ?? ''}
                  onChange={(e) => {
                    setContado((c) => ({ ...c, [f.productoId]: e.target.value }))
                    setError(null)
                  }}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="mt-3 space-y-2">
        <Input
          aria-label="Notas"
          placeholder={
            diferencias ? 'Qué pasó con lo que no coincide (obligatorio)' : 'Notas (opcional)'
          }
          value={notas}
          onChange={(e) => setNotas(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Vacío = llegó lo enviado. Si no llegó nada de un producto, poné 0.
        </p>
        <p className="min-h-5 text-sm text-destructive" role="alert">
          {error}
        </p>
        <Button disabled={guardando} onClick={() => void confirmar()}>
          Confirmar recepción{diferencias > 0 && ` (${diferencias} con diferencia)`}
        </Button>
      </div>
    </section>
  )
}
