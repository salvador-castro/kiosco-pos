import { formatARS, formatCantidad } from '@kiosco/shared'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, ClipboardCheck, Plus, Search } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Confirmar } from '@/components/confirmar'
import { EstadoVacio, Pagina } from '@/components/pagina'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { db } from '@/db/client'
import { listarCategorias } from '@/db/repos/catalogo'
import {
  buscarPorCodigo,
  listarProductos,
  listarPendientesRevision,
  setProductoActivo,
  type FiltroProductos,
  type ProductoFila,
} from '@/db/repos/productos'
import { useActor, usePuede } from '@/hooks/use-actor'
import { mensajeError } from '@/lib/errores'
import { cn } from '@/lib/utils'
import { NINGUNO } from './producto-form'

const POR_PAGINA = 50
type Estado = NonNullable<FiltroProductos['estado']>

export function ProductosPage() {
  const actor = useActor()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [busqueda, setBusqueda] = useState('')
  const [categoriaId, setCategoriaId] = useState(NINGUNO)
  const [estado, setEstado] = useState<Estado>('activos')
  const [pagina, setPagina] = useState(0)
  const [codigoNuevo, setCodigoNuevo] = useState<string | null>(null)
  const busquedaDiferida = useDeferredValue(busqueda)

  const filtro: FiltroProductos = {
    busqueda: busquedaDiferida,
    categoriaId: categoriaId === NINGUNO ? null : categoriaId,
    estado,
    limite: POR_PAGINA,
    desde: pagina * POR_PAGINA,
  }
  const productos = useQuery({
    queryKey: ['productos', actor.sedeId, filtro],
    queryFn: () => listarProductos(db, actor.sedeId, filtro),
    placeholderData: keepPreviousData,
  })
  const categorias = useQuery({ queryKey: ['categorias'], queryFn: () => listarCategorias(db) })

  const puedeGeneral = usePuede('productos.precio_general')
  const puedeRevisar = usePuede('productos.revisar')
  const pendientes = useQuery({
    queryKey: ['productos', 'pendientes'],
    queryFn: () => listarPendientesRevision(db),
    enabled: puedeRevisar,
  })

  const activo = useMutation({
    mutationFn: (p: ProductoFila) => setProductoActivo(db, actor, p.id, !p.activo),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['productos'] }),
    onError: (e) => toast.error(mensajeError(e)),
  })

  /** Enter with a barcode (typed or scanned): open it, or offer to create it. */
  const alEnter = async () => {
    const q = busqueda.trim()
    if (!/^\d{4,14}$/.test(q)) return
    const id = await buscarPorCodigo(db, q)
    if (id) void navigate(`/productos/${id}`)
    else setCodigoNuevo(q)
  }

  const total = productos.data?.total ?? 0
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA))

  return (
    <Pagina
      titulo="Productos"
      descripcion={`${total} producto${total === 1 ? '' : 's'}`}
      acciones={
        <>
          {puedeRevisar && !!pendientes.data?.length && (
            <Button variant="outline" onClick={() => void navigate('/productos/pendientes')}>
              <ClipboardCheck /> Pendientes de revisión
              <Badge variant="destructive">{pendientes.data.length}</Badge>
            </Button>
          )}
          <Button onClick={() => void navigate('/productos/nuevo')}>
            <Plus /> Nuevo producto
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-64 flex-1">
          <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            className="pl-8"
            placeholder="Buscar por nombre o escanear un código"
            value={busqueda}
            onChange={(e) => {
              setBusqueda(e.target.value)
              setPagina(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void alEnter()
              if (e.key === 'Escape') setBusqueda('')
            }}
          />
        </div>
        <Select
          value={categoriaId}
          onValueChange={(v) => {
            setCategoriaId(v)
            setPagina(0)
          }}
        >
          <SelectTrigger className="w-48" aria-label="Categoría">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NINGUNO}>Todas las categorías</SelectItem>
            {categorias.data?.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.nombre}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={estado}
          onValueChange={(v) => {
            setEstado(v as Estado)
            setPagina(0)
          }}
        >
          <SelectTrigger className="w-36" aria-label="Estado">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="activos">Activos</SelectItem>
            <SelectItem value="inactivos">Inactivos</SelectItem>
            <SelectItem value="todos">Todos</SelectItem>
            <SelectItem value="faltantes">Faltantes</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {productos.isError ? (
        <EstadoVacio>No se pudo cargar el listado: {mensajeError(productos.error)}</EstadoVacio>
      ) : productos.data?.filas.length === 0 ? (
        <EstadoVacio>
          {busqueda
            ? 'Ningún producto coincide con la búsqueda.'
            : estado !== 'todos' || categoriaId !== NINGUNO
              ? `Ningún producto con estos filtros.${estado === 'activos' ? ' «Activos» muestra solo los que se venden en esta sede.' : ''}`
              : 'Todavía no hay productos.'}
        </EstadoVacio>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Producto</TableHead>
                <TableHead>Categoría</TableHead>
                <TableHead className="text-right">Precio</TableHead>
                <TableHead className="text-right">Stock</TableHead>
                <TableHead className="w-24 text-center">Activo (todas)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {productos.data?.filas.map((p) => {
                const bajo = p.controlaStock && p.stockMinimo > 0 && p.stock <= p.stockMinimo
                return (
                  <TableRow
                    key={p.id}
                    className={cn(
                      'cursor-pointer',
                      !(p.activo && p.habilitado) && 'text-muted-foreground',
                    )}
                    onClick={() => void navigate(`/productos/${p.id}`)}
                  >
                    <TableCell>
                      <div className="flex items-center gap-2 font-medium">
                        {p.nombre}
                        {p.revisionPendiente && (
                          <Badge variant="outline">Pendiente de revisión</Badge>
                        )}
                        {!p.habilitado && (
                          <Badge variant="secondary">No se vende en esta sede</Badge>
                        )}
                      </div>
                      {p.codigos && (
                        <div className="font-mono text-xs text-muted-foreground">{p.codigos}</div>
                      )}
                    </TableCell>
                    <TableCell>{p.categoria ?? '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatARS(p.precioVenta)}
                      {p.unidadVenta === 'kg' && (
                        <span className="text-xs text-muted-foreground"> /kg</span>
                      )}
                      {p.precioPropio && (
                        <div className="text-xs text-muted-foreground">
                          propio de la sede · general {formatARS(p.precioGeneral)}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {p.controlaStock ? (
                        <span className={cn(bajo && 'font-medium text-destructive')}>
                          {formatCantidad(p.stock, p.unidadVenta)}
                        </span>
                      ) : (
                        <Badge variant="secondary">No controla</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-center" onClick={(e) => e.stopPropagation()}>
                      <Switch
                        checked={p.activo}
                        disabled={!puedeGeneral}
                        title={
                          puedeGeneral
                            ? undefined
                            : 'Activa o desactiva en todas las sedes: lo hace el dueño o el admin. Tu sede se maneja en "Por sede".'
                        }
                        aria-label={p.activo ? 'Desactivar en todas las sedes' : 'Activar'}
                        onCheckedChange={() => activo.mutate(p)}
                      />
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {paginas > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button
            variant="outline"
            size="sm"
            disabled={pagina === 0}
            onClick={() => setPagina((p) => p - 1)}
          >
            <ChevronLeft /> Anterior
          </Button>
          <span className="tabular-nums">
            {pagina + 1} / {paginas}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={pagina + 1 >= paginas}
            onClick={() => setPagina((p) => p + 1)}
          >
            Siguiente <ChevronRight />
          </Button>
        </div>
      )}

      <Confirmar
        abierto={codigoNuevo !== null}
        titulo="Código sin producto"
        descripcion={`Ningún producto tiene el código ${codigoNuevo ?? ''}. ¿Querés crear uno con ese código?`}
        accion="Crear producto"
        onConfirmar={() =>
          void navigate(`/productos/nuevo?codigo=${encodeURIComponent(codigoNuevo ?? '')}`)
        }
        onCerrar={() => setCodigoNuevo(null)}
      />
    </Pagina>
  )
}
