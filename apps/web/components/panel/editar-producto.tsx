'use client'

import {
  formatARS,
  formatCantidad,
  formatPesosInput,
  formatPorcentajeInput,
  margenDesdePrecio,
  parseCantidad,
  parsePesos,
  parsePorcentaje,
  precioDesdeMargen,
} from '@kiosco/shared'
import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, mensajeDeError } from '@/lib/cliente'
import { avisarError, avisarExito, confirmar } from '@/lib/toast'
import { useMe } from '@/components/panel/encabezado'

type Unidad = 'unidad' | 'kg'
interface Detalle {
  producto: {
    id: string
    nombre: string
    categoriaId: string | null
    proveedorId: string | null
    unidadVenta: Unidad
    costo: number
    margenBps: number | null
    precioVenta: number
    alicuotaIvaBps: number
    stockMinimo: number
    controlaStock: boolean
    activo: boolean
    revisionPendiente: boolean
    codigos: string[]
  }
  sedes: {
    sedeId: string
    nombre: string
    habilitado: boolean
    precioVenta: number | null
    stockMinimo: number | null
  }[]
  categorias: { id: string; nombre: string }[]
  proveedores: { id: string; nombre: string }[]
  redondeo: { paso: number; modo: 'arriba' | 'cercano' | 'abajo' }
}

interface Form {
  nombre: string
  codigos: string
  categoriaId: string
  proveedorId: string
  costo: string
  margen: string
  precio: string
  alicuotaIvaBps: number
  stockMinimo: string
  controlaStock: boolean
  activo: boolean
  revisado: boolean
  sedes: {
    sedeId: string
    nombre: string
    habilitado: boolean
    precio: string
    stockMinimo: string
  }[]
}

const selectCls = 'h-9 rounded-md border bg-transparent px-2 text-sm'
/** "0" is a valid minimum; anything else goes through parseCantidad. */
const leerMinimo = (txt: string, u: Unidad) =>
  /^\s*0+([.,]0*)?\s*$/.test(txt) ? 0 : parseCantidad(txt, u)
const cantidadInput = (v: number, u: Unidad) => formatCantidad(v, u).replace(/\s*(kg|u\.?)$/i, '')

function aForm(d: Detalle): Form {
  const p = d.producto
  return {
    nombre: p.nombre,
    codigos: p.codigos.join(' '),
    categoriaId: p.categoriaId ?? '',
    proveedorId: p.proveedorId ?? '',
    costo: formatPesosInput(p.costo),
    margen: p.margenBps === null ? '' : formatPorcentajeInput(p.margenBps),
    precio: formatPesosInput(p.precioVenta),
    alicuotaIvaBps: p.alicuotaIvaBps,
    stockMinimo: cantidadInput(p.stockMinimo, p.unidadVenta),
    controlaStock: p.controlaStock,
    activo: p.activo,
    revisado: p.revisionPendiente,
    sedes: d.sedes.map((s) => ({
      sedeId: s.sedeId,
      nombre: s.nombre,
      habilitado: s.habilitado,
      precio: s.precioVenta === null ? '' : formatPesosInput(s.precioVenta),
      stockMinimo: s.stockMinimo === null ? '' : cantidadInput(s.stockMinimo, p.unidadVenta),
    })),
  }
}

const tokens = (s: string) =>
  s
    .split(/[\s,;]+/)
    .map((c) => c.trim())
    .filter(Boolean)

/**
 * Barcode editor: chips + an input that adds a code on Enter. A barcode scanner types the
 * code and sends Enter, so scanning adds a chip; codes can also be typed or removed by hand.
 */
function EditorCodigos({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const codigos = tokens(value)
  const [texto, setTexto] = useState('')
  const agregar = (raw: string) => {
    const nuevos = tokens(raw)
    if (!nuevos.length) return
    const juntos = [...codigos]
    for (const c of nuevos) if (!juntos.includes(c)) juntos.push(c)
    onChange(juntos.join(' '))
    setTexto('')
  }
  const quitar = (c: string) => onChange(codigos.filter((x) => x !== c).join(' '))
  return (
    <div className="flex flex-col gap-2">
      {codigos.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {codigos.map((c) => (
            <span
              key={c}
              className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs"
            >
              {c}
              <button
                type="button"
                onClick={() => quitar(c)}
                aria-label={`Quitar ${c}`}
                className="text-muted-foreground hover:text-destructive"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <Input
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            agregar(texto)
          }
        }}
        onBlur={() => texto.trim() && agregar(texto)}
        placeholder="Escaneá un código (o escribilo y Enter)"
      />
    </div>
  )
}

/** Editor of one product (general and per-sede values). */
export function EditarProducto({
  id,
  onCerrar,
  onGuardado,
}: {
  id: string
  onCerrar: () => void
  onGuardado: () => void
}) {
  const [d, setD] = useState<Detalle | null>(null)
  const [f, setF] = useState<Form | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [eliminando, setEliminando] = useState(false)
  const { me } = useMe()
  const puedeEliminar = !!me?.permisos.includes('productos.eliminar')

  async function eliminar() {
    if (!d) return
    if (
      !(await confirmar(
        `¿Eliminar "${d.producto.nombre}"? Dejará de estar en el panel y en las cajas.`,
        { confirmar: 'Eliminar' },
      ))
    )
      return
    setEliminando(true)
    try {
      await api(`/api/productos/${d.producto.id}`, { method: 'DELETE' })
      avisarExito(`“${d.producto.nombre}” eliminado.`)
      onGuardado()
    } catch (e) {
      avisarError(e)
    } finally {
      setEliminando(false)
    }
  }

  useEffect(() => {
    let vivo = true
    api<Detalle>(`/api/productos/${id}`).then(
      (r) => {
        if (!vivo) return
        setD(r)
        setF(aForm(r))
        setError(null)
      },
      (e: unknown) => vivo && setError(mensajeDeError(e)),
    )
    return () => {
      vivo = false
    }
  }, [id])

  if (!d || !f) {
    return (
      <Card>
        <CardContent className="py-4 text-sm text-muted-foreground">
          {error ?? 'Cargando producto…'}
        </CardContent>
      </Card>
    )
  }
  const unidad = d.producto.unidadVenta
  const set = (cambio: Partial<Form>) => setF({ ...f, ...cambio })

  /** With a margin, the price follows the cost, rounded like the cajas do. */
  const conCosto = (costoTxt: string, margenTxt: string): Partial<Form> => {
    const costo = parsePesos(costoTxt)
    const margen = margenTxt.trim() ? parsePorcentaje(margenTxt) : null
    if (costo === null || margen === null) return { costo: costoTxt, margen: margenTxt }
    return {
      costo: costoTxt,
      margen: margenTxt,
      precio: formatPesosInput(precioDesdeMargen(costo, margen, d.redondeo)),
    }
  }

  async function guardar() {
    if (!d || !f) return
    const costo = parsePesos(f.costo)
    const precio = parsePesos(f.precio)
    const margen = f.margen.trim() ? parsePorcentaje(f.margen) : null
    const stockMinimo = f.stockMinimo.trim() ? leerMinimo(f.stockMinimo, unidad) : 0
    if (costo === null) return avisarError('Costo inválido')
    if (precio === null) return avisarError('Precio inválido')
    if (f.margen.trim() && margen === null) return avisarError('Margen inválido')
    if (stockMinimo === null) return avisarError('Stock mínimo inválido')
    const sedes = []
    for (const s of f.sedes) {
      const p = s.precio.trim() ? parsePesos(s.precio) : null
      const m = s.stockMinimo.trim() ? leerMinimo(s.stockMinimo, unidad) : null
      if (s.precio.trim() && p === null) return avisarError(`Precio inválido en ${s.nombre}`)
      if (s.stockMinimo.trim() && m === null)
        return avisarError(`Stock mínimo inválido en ${s.nombre}`)
      sedes.push({ sedeId: s.sedeId, habilitado: s.habilitado, precioVenta: p, stockMinimo: m })
    }
    setGuardando(true)
    try {
      await api(`/api/productos/${d.producto.id}`, {
        body: {
          nombre: f.nombre,
          codigos: f.codigos
            .split(/[\s,;]+/)
            .map((c) => c.trim())
            .filter(Boolean),
          categoriaId: f.categoriaId || null,
          proveedorId: f.proveedorId || null,
          costo,
          margenBps: margen,
          precioVenta: precio,
          alicuotaIvaBps: f.alicuotaIvaBps,
          stockMinimo,
          controlaStock: f.controlaStock,
          activo: f.activo,
          revisado: d.producto.revisionPendiente && f.revisado,
          sedes,
        },
      })
      avisarExito('Cambios guardados.')
      onGuardado()
    } catch (e) {
      avisarError(e)
    } finally {
      setGuardando(false)
    }
  }

  const costo = parsePesos(f.costo)
  const precio = parsePesos(f.precio)
  const margenReal = costo !== null && precio !== null ? margenDesdePrecio(costo, precio) : null

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Editar producto
          {d.producto.revisionPendiente && <Badge variant="outline">Creado por un encargado</Badge>}
        </CardTitle>
        <CardDescription>
          La unidad se cambia en la caja. Los cambios llegan a las cajas en la próxima
          sincronización. El stock de cada sede se ajusta en la sección Stock.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1 sm:col-span-3">
            <Label htmlFor="ep-nombre">Nombre</Label>
            <Input
              id="ep-nombre"
              value={f.nombre}
              onChange={(e) => set({ nombre: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1 sm:col-span-3">
            <Label htmlFor="ep-codigos">Códigos de barra</Label>
            <EditorCodigos value={f.codigos} onChange={(v) => set({ codigos: v })} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ep-cat">Categoría</Label>
            <Combobox
              id="ep-cat"
              value={f.categoriaId}
              onChange={(v) => set({ categoriaId: v })}
              options={d.categorias.map((c) => ({ value: c.id, label: c.nombre }))}
              vacioLabel="Sin categoría"
              placeholder="Elegí una categoría"
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ep-prov">Proveedor</Label>
            <Combobox
              id="ep-prov"
              value={f.proveedorId}
              onChange={(v) => set({ proveedorId: v })}
              options={d.proveedores.map((c) => ({ value: c.id, label: c.nombre }))}
              vacioLabel="Sin proveedor"
              placeholder="Elegí un proveedor"
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ep-iva">IVA</Label>
            <select
              id="ep-iva"
              className={selectCls}
              value={f.alicuotaIvaBps}
              onChange={(e) => set({ alicuotaIvaBps: Number(e.target.value) })}
            >
              {[2100, 1050, 2700, 0].map((a) => (
                <option key={a} value={a}>
                  {formatPorcentajeInput(a)}%
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ep-costo">Costo{unidad === 'kg' ? ' por kg' : ''}</Label>
            <Input
              id="ep-costo"
              inputMode="decimal"
              value={f.costo}
              onChange={(e) => set(conCosto(e.target.value, f.margen))}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ep-margen">Margen % (vacío: precio fijo)</Label>
            <Input
              id="ep-margen"
              inputMode="decimal"
              value={f.margen}
              onChange={(e) => set(conCosto(f.costo, e.target.value))}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ep-precio">Precio de venta</Label>
            <Input
              id="ep-precio"
              inputMode="decimal"
              value={f.precio}
              onChange={(e) => set({ precio: e.target.value, margen: '' })}
            />
            {margenReal !== null && (
              <span className="text-xs text-muted-foreground">
                Margen sobre el costo: {formatPorcentajeInput(margenReal)}%
              </span>
            )}
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ep-min">Stock mínimo{unidad === 'kg' ? ' (kg)' : ''}</Label>
            <Input
              id="ep-min"
              inputMode="decimal"
              value={f.stockMinimo}
              onChange={(e) => set({ stockMinimo: e.target.value })}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={f.controlaStock}
              onChange={(e) => set({ controlaStock: e.target.checked })}
            />
            Controla stock
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={f.activo}
              onChange={(e) => set({ activo: e.target.checked })}
            />
            Activo (se vende)
          </label>
        </div>

        <div className="flex flex-col gap-2 border-t pt-3">
          <h3 className="text-sm font-medium">Por sede</h3>
          <p className="text-xs text-muted-foreground">
            Precio y stock mínimo propios de la sede; vacíos, usa los generales (
            {precio !== null ? formatARS(precio) : '—'}).
          </p>
          {f.sedes.map((s, i) => {
            const cambiar = (c: Partial<Form['sedes'][number]>) =>
              set({ sedes: f.sedes.map((x, j) => (j === i ? { ...x, ...c } : x)) })
            return (
              <div key={s.sedeId} className="grid items-end gap-3 sm:grid-cols-4">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={s.habilitado}
                    onChange={(e) => cambiar({ habilitado: e.target.checked })}
                  />
                  {s.nombre}
                </label>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`ep-p-${s.sedeId}`} className="text-xs">
                    Precio propio
                  </Label>
                  <Input
                    id={`ep-p-${s.sedeId}`}
                    inputMode="decimal"
                    placeholder="General"
                    value={s.precio}
                    disabled={!s.habilitado}
                    onChange={(e) => cambiar({ precio: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`ep-m-${s.sedeId}`} className="text-xs">
                    Stock mínimo propio
                  </Label>
                  <Input
                    id={`ep-m-${s.sedeId}`}
                    inputMode="decimal"
                    placeholder="General"
                    value={s.stockMinimo}
                    disabled={!s.habilitado}
                    onChange={(e) => cambiar({ stockMinimo: e.target.value })}
                  />
                </div>
                {!s.habilitado && (
                  <span className="text-xs text-muted-foreground">No se vende en esta sede</span>
                )}
              </div>
            )
          })}
        </div>

        {d.producto.revisionPendiente && (
          <label className="flex items-center gap-2 border-t pt-3 text-sm">
            <input
              type="checkbox"
              checked={f.revisado}
              onChange={(e) => set({ revisado: e.target.checked })}
            />
            Marcar como revisado (lo creó un encargado: revisá en qué sedes se vende y su precio)
          </label>
        )}
        <div className="flex gap-2">
          <Button onClick={() => void guardar()} disabled={guardando || eliminando}>
            {guardando ? 'Guardando…' : 'Guardar'}
          </Button>
          <Button variant="outline" onClick={onCerrar} disabled={eliminando}>
            Cerrar
          </Button>
          {puedeEliminar && (
            <Button
              variant="destructive"
              className="ml-auto"
              onClick={() => void eliminar()}
              disabled={guardando || eliminando}
            >
              {eliminando ? 'Eliminando…' : 'Eliminar'}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
