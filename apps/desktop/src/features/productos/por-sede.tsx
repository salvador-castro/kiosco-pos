import {
  formatARS,
  formatCantidad,
  formatPesosInput,
  parseCantidad,
  parsePesos,
  ROLES_TODAS_LAS_SEDES,
} from '@kiosco/shared'
import { useQueryClient } from '@tanstack/react-query'
import { ClipboardCheck, Store } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { db } from '@/db/client'
import {
  guardarValoresSede,
  revisarProducto,
  type ProductoDetalle,
  type ValoresEnSede,
} from '@/db/repos/productos'
import { useActor, usePuede } from '@/hooks/use-actor'
import { mensajeError } from '@/lib/errores'
import { useSesion } from '@/stores/sesion'

/**
 * Per-sede values (enabled, own price, own min stock). Dueño/admin edit every sede; an
 * encargado only the sede of this caja, and only the enable switch and the min stock —
 * the per-sede own price is set by dueño/admin.
 */
export function ValoresPorSede({ producto }: { producto: ProductoDetalle }) {
  const actor = useActor()
  const rol = useSesion((s) => s.perfil?.rol)
  const puede = usePuede('productos.valores_sede')
  const todas = !!rol && ROLES_TODAS_LAS_SEDES.includes(rol)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Store className="size-4" /> Por sede
        </CardTitle>
        <CardDescription>
          Vacío = valores generales ({formatARS(producto.precioVenta)}
          {producto.unidadVenta === 'kg' ? '/kg' : ''}). Un precio propio solo vale en esa sede.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {producto.porSede.map((v) => (
          <FilaSede
            key={v.sedeId}
            producto={producto}
            valores={v}
            esEstaSede={v.sedeId === actor.sedeId}
            editable={puede && (todas || v.sedeId === actor.sedeId)}
            precioEditable={puede && todas}
          />
        ))}
      </CardContent>
    </Card>
  )
}

function FilaSede({
  producto,
  valores,
  esEstaSede,
  editable,
  precioEditable,
}: {
  producto: ProductoDetalle
  valores: ValoresEnSede
  esEstaSede: boolean
  editable: boolean
  precioEditable: boolean
}) {
  const actor = useActor()
  const queryClient = useQueryClient()
  const [habilitado, setHabilitado] = useState(valores.habilitado)
  const [precio, setPrecio] = useState(
    valores.precioVenta === null ? '' : formatPesosInput(valores.precioVenta),
  )
  const [minimo, setMinimo] = useState(
    valores.stockMinimo === null
      ? ''
      : formatCantidad(valores.stockMinimo, producto.unidadVenta).replace(/\s*kg$/, ''),
  )
  const [guardando, setGuardando] = useState(false)

  const guardar = async () => {
    const precioVenta = precio.trim() === '' ? null : parsePesos(precio)
    if (precioVenta === 0 || (precio.trim() !== '' && precioVenta === null)) {
      return toast.error('Precio inválido (ej.: 1.234,50)')
    }
    const t = minimo.trim()
    const stockMinimo =
      t === '' ? null : /^0+([.,]0*)?$/.test(t) ? 0 : parseCantidad(t, producto.unidadVenta)
    if (t !== '' && stockMinimo === null) return toast.error('Stock mínimo inválido')
    setGuardando(true)
    try {
      await guardarValoresSede(db, actor, producto.id, valores.sedeId, {
        habilitado,
        precioVenta,
        stockMinimo,
      })
      await queryClient.invalidateQueries({ queryKey: ['producto', producto.id] })
      await queryClient.invalidateQueries({ queryKey: ['productos'] })
      toast.success(`Guardado para ${valores.sedeNombre}`)
    } catch (e) {
      toast.error(mensajeError(e))
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">
          {valores.sedeNombre}
          {esEstaSede && <span className="ml-1.5 text-xs text-muted-foreground">(esta caja)</span>}
        </span>
        <label className="flex items-center gap-2 text-sm">
          Se vende
          <Switch
            aria-label={`Se vende en ${valores.sedeNombre}`}
            checked={habilitado}
            disabled={!editable}
            onCheckedChange={setHabilitado}
          />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Input
          aria-label={`Precio propio en ${valores.sedeNombre}`}
          inputMode="decimal"
          placeholder={`General ${formatPesosInput(producto.precioVenta)}`}
          title={
            editable && !precioEditable
              ? 'El precio por sede lo fija el dueño o el admin'
              : undefined
          }
          value={precio}
          disabled={!precioEditable}
          onChange={(e) => setPrecio(e.target.value)}
        />
        <Input
          aria-label={`Stock mínimo en ${valores.sedeNombre}`}
          inputMode="decimal"
          placeholder="Mínimo general"
          value={minimo}
          disabled={!editable}
          onChange={(e) => setMinimo(e.target.value)}
        />
      </div>
      {editable && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="w-full"
          disabled={guardando}
          onClick={() => void guardar()}
        >
          Guardar {valores.sedeNombre}
        </Button>
      )}
    </div>
  )
}

/** Banner on a product created by an encargado and not reviewed yet. */
export function AvisoRevision({ producto }: { producto: ProductoDetalle }) {
  const actor = useActor()
  const queryClient = useQueryClient()
  const puedeRevisar = usePuede('productos.revisar')
  const [enviando, setEnviando] = useState(false)
  if (!producto.revisionPendiente) return null

  const revisar = async () => {
    setEnviando(true)
    try {
      await revisarProducto(db, actor, producto.id)
      await queryClient.invalidateQueries({ queryKey: ['producto', producto.id] })
      await queryClient.invalidateQueries({ queryKey: ['productos'] })
      toast.success('Producto revisado')
    } catch (e) {
      toast.error(mensajeError(e))
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
      <div className="space-y-0.5">
        <p className="flex items-center gap-2 font-medium">
          Pendiente de revisión <Badge variant="outline">sin costo</Badge>
        </p>
        <p className="text-muted-foreground">
          Lo creó {producto.creadoPorNombre ?? 'un encargado'}: solo se vende en su sede.
          {puedeRevisar
            ? ' Revisá el precio general, el costo y en qué sedes se vende, y marcalo como revisado.'
            : ' El dueño o el admin lo tienen que revisar.'}
        </p>
      </div>
      {puedeRevisar && (
        <Button type="button" disabled={enviando} onClick={() => void revisar()}>
          <ClipboardCheck /> Marcar como revisado
        </Button>
      )}
    </div>
  )
}
