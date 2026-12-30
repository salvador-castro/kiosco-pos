import {
  ALICUOTAS_IVA_BPS,
  formatCantidad,
  gtinValido,
  UNIDADES_VENTA,
  validarCodigoBarras,
} from '@kiosco/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Barcode, TriangleAlert, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { Campo } from '@/components/campo'
import { EstadoVacio, Pagina } from '@/components/pagina'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { db } from '@/db/client'
import { listarCategorias, listarProveedores } from '@/db/repos/catalogo'
import { leerConfig } from '@/db/repos/config'
import {
  actualizarProducto,
  crearProducto,
  obtenerProducto,
  type ProductoDetalle,
} from '@/db/repos/productos'
import { useActor, usePuede } from '@/hooks/use-actor'
import { mensajeError } from '@/lib/errores'
import {
  aFormulario,
  desdeFormulario,
  FORM_VACIO,
  margenRecalculado,
  NINGUNO,
  precioRecalculado,
  type ErroresForm,
  type ProductoForm,
} from './producto-form'
import { AvisoRevision, ValoresPorSede } from './por-sede'

const UNIDAD_LABEL = { unidad: 'Por unidad', kg: 'Por kilo (pesable)' } as const
const alicuotaLabel = (bps: number) => `${(bps / 100).toLocaleString('es-AR')}%`

/** /productos/nuevo (optionally ?codigo=… from the scanner) and /productos/:id. */
export function ProductoPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const esNuevo = !id
  const actor = useActor()
  const detalle = useQuery({
    queryKey: ['producto', id, actor.sedeId],
    queryFn: () => obtenerProducto(db, id ?? '', actor.sedeId),
    enabled: !esNuevo,
  })

  if (!esNuevo && detalle.isPending) return null
  if (!esNuevo && !detalle.data) {
    return (
      <Pagina titulo="Producto">
        <EstadoVacio>El producto no existe o fue borrado.</EstadoVacio>
      </Pagina>
    )
  }
  const inicial = detalle.data
    ? aFormulario(detalle.data)
    : { ...FORM_VACIO, codigos: params.get('codigo') ? [params.get('codigo') ?? ''] : [] }

  return (
    <FormularioProducto
      key={id ?? 'nuevo'}
      id={id}
      inicial={inicial}
      detalle={detalle.data ?? null}
      stock={detalle.data ? formatCantidad(detalle.data.stock, detalle.data.unidadVenta) : null}
    />
  )
}

function FormularioProducto({
  id,
  inicial,
  detalle,
  stock,
}: {
  id: string | undefined
  inicial: ProductoForm
  detalle: ProductoDetalle | null
  stock: string | null
}) {
  const actor = useActor()
  // Encargado: the cost, IVA, min stock, stock control and active switch are read-only on
  // existing products (dueño/admin); the sale price they can change (`productos.precio`).
  // On a new product they set the price (it also becomes their sede's own price) but no cost.
  const puedeGeneral = usePuede('productos.precio_general')
  const puedePrecio = usePuede('productos.precio')
  const puedeStock = usePuede('stock.gestionar')
  const bloqueaGenerales = !!id && !puedeGeneral
  const bloqueaPrecio = !!id && !puedePrecio
  const ayudaGeneral = (deTuSede: string) =>
    `Lo cambian el dueño o el admin. ${deTuSede} de tu sede está en «Por sede».`
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [f, setF] = useState(inicial)
  const [errores, setErrores] = useState<ErroresForm>({})
  const [codigo, setCodigo] = useState('')
  const [guardando, setGuardando] = useState(false)

  const config = useQuery({ queryKey: ['config'], queryFn: () => leerConfig(db) })
  const categorias = useQuery({ queryKey: ['categorias'], queryFn: () => listarCategorias(db) })
  const proveedores = useQuery({ queryKey: ['proveedores'], queryFn: () => listarProveedores(db) })
  const redondeo = {
    paso: config.data?.redondeo_paso ?? 0,
    modo: config.data?.redondeo_modo ?? 'arriba',
  }

  const set = <K extends keyof ProductoForm>(campo: K, valor: ProductoForm[K]) => {
    setF((prev) => ({ ...prev, [campo]: valor }))
    setErrores((prev) => ({ ...prev, [campo]: undefined }))
  }
  // Cost/margin → price, price → margin. Only on user edits, so they never loop.
  const setCosto = (costo: string) => {
    setF((p) => ({ ...p, costo, precio: precioRecalculado(costo, p.margen, redondeo) ?? p.precio }))
  }
  const setMargen = (margen: string) => {
    setF((p) => ({
      ...p,
      margen,
      precio: precioRecalculado(p.costo, margen, redondeo) ?? p.precio,
    }))
  }
  const setPrecio = (precio: string) => {
    setF((p) => ({ ...p, precio, margen: margenRecalculado(p.costo, precio) ?? p.margen }))
    setErrores((p) => ({ ...p, precio: undefined }))
  }

  const agregarCodigo = () => {
    const c = codigo.trim()
    if (!c) return
    const error = validarCodigoBarras(c)
    if (error) return setErrores((p) => ({ ...p, codigos: error }))
    if (!f.codigos.includes(c)) set('codigos', [...f.codigos, c])
    setCodigo('')
  }

  const guardar = async () => {
    const r = desdeFormulario(f)
    if (!r.ok) {
      setErrores(r.errores)
      return
    }
    setGuardando(true)
    try {
      if (id) await actualizarProducto(db, actor, id, r.datos)
      else await crearProducto(db, actor, r.datos)
      await queryClient.invalidateQueries({ queryKey: ['productos'] })
      await queryClient.invalidateQueries({ queryKey: ['producto', id] })
      toast.success(id ? 'Producto actualizado' : `Producto ${f.nombre.trim()} creado`)
      void navigate('/productos')
    } catch (e) {
      toast.error(mensajeError(e))
    } finally {
      setGuardando(false)
    }
  }

  // Esc goes back to the list (when no dialog/select is open).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) void navigate('/productos')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])

  const sinGtinValido = f.codigos.filter((c) => gtinValido(c) === false)

  return (
    <Pagina
      titulo={id ? 'Editar producto' : 'Nuevo producto'}
      descripcion={stock !== null ? `Stock en esta sede: ${stock}` : undefined}
      acciones={
        <>
          {id && puedeStock && (
            <Button variant="outline" onClick={() => void navigate(`/productos/${id}/stock`)}>
              Stock e historial
            </Button>
          )}
          <Button variant="ghost" onClick={() => void navigate('/productos')}>
            <ArrowLeft /> Volver
          </Button>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void guardar()
        }}
        className="grid gap-4 lg:grid-cols-[1fr_20rem]"
      >
        {detalle && (
          <div className="lg:col-span-2">
            <AvisoRevision producto={detalle} />
          </div>
        )}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Datos</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <Campo id="nombre" label="Nombre" error={errores.nombre}>
                <Input
                  id="nombre"
                  autoFocus
                  value={f.nombre}
                  onChange={(e) => set('nombre', e.target.value)}
                />
              </Campo>
              <div className="grid gap-4 sm:grid-cols-2">
                <Campo id="categoria" label="Categoría">
                  <Select value={f.categoriaId} onValueChange={(v) => set('categoriaId', v)}>
                    <SelectTrigger id="categoria" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NINGUNO}>Sin categoría</SelectItem>
                      {categorias.data?.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.nombre}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Campo>
                <Campo id="proveedor" label="Proveedor">
                  <Select value={f.proveedorId} onValueChange={(v) => set('proveedorId', v)}>
                    <SelectTrigger id="proveedor" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NINGUNO}>Sin proveedor</SelectItem>
                      {proveedores.data?.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.nombre}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Campo>
              </div>
              <Campo id="unidad" label="Se vende">
                <Select
                  value={f.unidadVenta}
                  onValueChange={(v) => set('unidadVenta', v as ProductoForm['unidadVenta'])}
                >
                  <SelectTrigger id="unidad" className="w-full sm:w-64">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {UNIDADES_VENTA.map((u) => (
                      <SelectItem key={u} value={u}>
                        {UNIDAD_LABEL[u]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Campo>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Precio general</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <Campo
                  id="costo"
                  label={`Costo${f.unidadVenta === 'kg' ? ' por kg' : ''}`}
                  error={errores.costo}
                  ayuda={puedeGeneral ? undefined : 'Lo carga el dueño o el admin'}
                >
                  <Input
                    id="costo"
                    inputMode="decimal"
                    placeholder="0"
                    disabled={!puedeGeneral}
                    value={f.costo}
                    onChange={(e) => setCosto(e.target.value)}
                  />
                </Campo>
                <Campo
                  id="margen"
                  label="Margen %"
                  error={errores.margen}
                  ayuda={f.costo.trim() ? undefined : 'Necesita el costo'}
                >
                  <Input
                    id="margen"
                    inputMode="decimal"
                    value={f.margen}
                    disabled={!f.costo.trim() || !puedeGeneral}
                    onChange={(e) => setMargen(e.target.value)}
                  />
                </Campo>
                <Campo
                  id="precio"
                  label={`Precio de venta${f.unidadVenta === 'kg' ? ' por kg' : ''}`}
                  error={errores.precio}
                  ayuda={
                    bloqueaPrecio
                      ? ayudaGeneral('El precio')
                      : redondeo.paso
                        ? `Redondeo a $${redondeo.paso / 100}`
                        : 'IVA incluido'
                  }
                >
                  <Input
                    id="precio"
                    inputMode="decimal"
                    className="font-semibold"
                    disabled={bloqueaPrecio}
                    value={f.precio}
                    onChange={(e) => setPrecio(e.target.value)}
                  />
                </Campo>
              </div>
              <Campo id="iva" label="Alícuota de IVA" className="sm:w-48">
                <Select
                  value={f.alicuotaIvaBps}
                  disabled={bloqueaGenerales}
                  onValueChange={(v) => set('alicuotaIvaBps', v)}
                >
                  <SelectTrigger id="iva" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ALICUOTAS_IVA_BPS.map((a) => (
                      <SelectItem key={a} value={String(a)}>
                        {alicuotaLabel(a)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Campo>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Barcode className="size-4" /> Códigos de barras
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <Campo id="codigo" label="Escaneá o escribí y Enter" error={errores.codigos}>
                <Input
                  id="codigo"
                  inputMode="numeric"
                  value={codigo}
                  onChange={(e) => {
                    setCodigo(e.target.value)
                    setErrores((p) => ({ ...p, codigos: undefined }))
                  }}
                  onKeyDown={(e) => {
                    // The scanner ends with Enter: add the code, don't submit the form.
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      agregarCodigo()
                    }
                  }}
                />
              </Campo>
              {f.codigos.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sin códigos.</p>
              ) : (
                <ul className="flex flex-wrap gap-1.5">
                  {f.codigos.map((c) => (
                    <li key={c}>
                      <Badge variant="secondary" className="gap-1 font-mono">
                        {c}
                        <button
                          type="button"
                          aria-label={`Quitar ${c}`}
                          onClick={() =>
                            set(
                              'codigos',
                              f.codigos.filter((x) => x !== c),
                            )
                          }
                        >
                          <X className="size-3" />
                        </button>
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
              {sinGtinValido.length > 0 && (
                <p className="flex gap-1.5 text-xs text-amber-600 dark:text-amber-400">
                  <TriangleAlert className="size-3.5 shrink-0" />
                  {sinGtinValido.join(', ')}: el dígito verificador no coincide. Revisá que esté
                  bien escrito (se puede guardar igual).
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Stock</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="controla">Controlar stock</Label>
                <Switch
                  id="controla"
                  checked={f.controlaStock}
                  disabled={bloqueaGenerales}
                  onCheckedChange={(v) => set('controlaStock', v)}
                />
              </div>
              {f.controlaStock && (
                <>
                  <Campo
                    id="minimo"
                    label={`Stock mínimo ${puedeGeneral || id ? 'general' : 'en tu sede'}${f.unidadVenta === 'kg' ? ' (kg)' : ''}`}
                    error={errores.stockMinimo}
                    ayuda={
                      bloqueaGenerales
                        ? ayudaGeneral('El mínimo')
                        : puedeGeneral
                          ? 'Aparece en faltantes por debajo de este valor.'
                          : 'Solo para tu sede. Aparece en faltantes por debajo de este valor.'
                    }
                  >
                    <Input
                      id="minimo"
                      inputMode="decimal"
                      disabled={bloqueaGenerales}
                      value={f.stockMinimo}
                      onChange={(e) => set('stockMinimo', e.target.value)}
                    />
                  </Campo>
                  {!id && (
                    <Campo
                      id="inicial"
                      label={`Stock inicial${f.unidadVenta === 'kg' ? ' (kg)' : ''}`}
                      error={errores.stockInicial}
                      ayuda="Opcional, en esta sede. Queda como ajuste con motivo «stock inicial»."
                    >
                      <Input
                        id="inicial"
                        inputMode="decimal"
                        value={f.stockInicial}
                        onChange={(e) => set('stockInicial', e.target.value)}
                      />
                    </Campo>
                  )}
                </>
              )}
              <div className="flex items-center justify-between gap-3 border-t pt-4">
                <Label htmlFor="activo">Activo en todas las sedes</Label>
                <Switch
                  id="activo"
                  checked={f.activo}
                  disabled={bloqueaGenerales}
                  onCheckedChange={(v) => set('activo', v)}
                />
              </div>
            </CardContent>
          </Card>

          {detalle && <ValoresPorSede producto={detalle} />}

          <Button type="submit" className="w-full" size="lg" disabled={guardando}>
            {guardando ? 'Guardando…' : 'Guardar'}
          </Button>
        </div>
      </form>
    </Pagina>
  )
}
