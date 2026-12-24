'use client'

import { formatARS, formatPesosInput, parsePorcentaje } from '@kiosco/shared'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, mensajeDeError } from '@/lib/cliente'

interface Resultado {
  productos: number
  cambios: number
  sinMargen: number
  redondeo: { paso: number; modo: 'arriba' | 'cercano' | 'abajo' }
  muestra: {
    productoId: string
    nombre: string
    sede: string | null
    precioAnterior: number
    precioNuevo: number
    costoAnterior: number | null
    costoNuevo: number | null
  }[]
  aplicado: boolean
}

const selectCls = 'h-9 rounded-md border bg-transparent px-2 text-sm'
const MODO = { arriba: 'hacia arriba', cercano: 'al más cercano', abajo: 'hacia abajo' }

/** Bulk price (or cost) update by percentage, with a preview before applying. */
export function ActualizarPrecios({ alTerminar }: { alTerminar: () => void }) {
  const [abierto, setAbierto] = useState(false)
  const [base, setBase] = useState<'precio' | 'costo'>('precio')
  const [sentido, setSentido] = useState<1 | -1>(1)
  const [porcentaje, setPorcentaje] = useState('')
  const [categoriaId, setCategoriaId] = useState('')
  const [proveedorId, setProveedorId] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [preciosDeSede, setPreciosDeSede] = useState(true)
  const [categorias, setCategorias] = useState<{ id: string; nombre: string }[]>([])
  const [proveedores, setProveedores] = useState<{ id: string; nombre: string }[]>([])
  const [vista, setVista] = useState<Resultado | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)

  useEffect(() => {
    if (!abierto) return
    void api<{ categorias: { id: string; nombre: string }[] }>('/api/categorias').then(
      (r) => setCategorias(r.categorias),
      () => undefined,
    )
    void api<{ proveedores: { id: string; nombre: string }[] }>('/api/proveedores').then(
      (r) => setProveedores(r.proveedores),
      () => undefined,
    )
  }, [abierto])

  if (!abierto) {
    return (
      <div>
        <Button variant="outline" onClick={() => setAbierto(true)}>
          Actualizar precios por porcentaje
        </Button>
      </div>
    )
  }

  const pedido = (confirmar: boolean) => {
    const bps = parsePorcentaje(porcentaje)
    if (bps === null || bps === 0) return null
    return {
      base,
      porcentajeBps: sentido * bps,
      categoriaId: categoriaId || null,
      proveedorId: proveedorId || null,
      busqueda: busqueda.trim() || undefined,
      preciosDeSede,
      confirmar,
    }
  }

  async function enviar(confirmar: boolean) {
    const body = pedido(confirmar)
    if (!body) return setMsg('Escribí un porcentaje (por ejemplo, 10 o 7,5)')
    setOcupado(true)
    setMsg(null)
    try {
      const r = await api<Resultado>('/api/productos/precios', { body })
      if (confirmar) {
        setMsg(
          `Listo: ${r.cambios} precios actualizados. Llegan a las cajas en la próxima sincronización.`,
        )
        setVista(null)
        alTerminar()
      } else {
        setVista(r)
      }
    } catch (e) {
      setMsg(mensajeDeError(e))
    } finally {
      setOcupado(false)
    }
  }

  // Any change to the criteria invalidates the preview.
  const cambiar =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v)
      setVista(null)
    }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Actualizar precios</CardTitle>
        <CardDescription>
          Sube o baja por un porcentaje el precio de venta (o el costo: con margen, el precio lo
          sigue) de los productos que elijas. Primero se ve qué cambia; nada se guarda hasta
          confirmar.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor="ap-base">Qué cambia</Label>
            <select
              id="ap-base"
              className={selectCls}
              value={base}
              onChange={(e) => cambiar(setBase)(e.target.value as 'precio' | 'costo')}
            >
              <option value="precio">Precio de venta</option>
              <option value="costo">Costo</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ap-sentido">Sube o baja</Label>
            <select
              id="ap-sentido"
              className={selectCls}
              value={sentido}
              onChange={(e) => cambiar(setSentido)(Number(e.target.value) as 1 | -1)}
            >
              <option value={1}>Sube</option>
              <option value={-1}>Baja</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ap-pct">Porcentaje</Label>
            <Input
              id="ap-pct"
              inputMode="decimal"
              placeholder="10"
              value={porcentaje}
              onChange={(e) => cambiar(setPorcentaje)(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ap-cat">Categoría</Label>
            <select
              id="ap-cat"
              className={selectCls}
              value={categoriaId}
              onChange={(e) => cambiar(setCategoriaId)(e.target.value)}
            >
              <option value="">Todas</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ap-prov">Proveedor</Label>
            <select
              id="ap-prov"
              className={selectCls}
              value={proveedorId}
              onChange={(e) => cambiar(setProveedorId)(e.target.value)}
            >
              <option value="">Todos</option>
              {proveedores.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1 sm:col-span-2">
            <Label htmlFor="ap-busq">Nombre contiene</Label>
            <Input
              id="ap-busq"
              value={busqueda}
              onChange={(e) => cambiar(setBusqueda)(e.target.value)}
            />
          </div>
          {base === 'precio' && (
            <label className="flex items-center gap-2 self-end text-sm">
              <input
                type="checkbox"
                checked={preciosDeSede}
                onChange={(e) => cambiar(setPreciosDeSede)(e.target.checked)}
              />
              También los precios propios de cada sede
            </label>
          )}
        </div>

        <div className="flex gap-2">
          <Button variant="outline" disabled={ocupado} onClick={() => void enviar(false)}>
            Ver qué cambia
          </Button>
          <Button
            disabled={ocupado || !vista || vista.cambios === 0}
            onClick={() => {
              if (vista && window.confirm(`Se actualizan ${vista.cambios} precios. ¿Confirmás?`)) {
                void enviar(true)
              }
            }}
          >
            Confirmar
          </Button>
          <Button variant="ghost" onClick={() => setAbierto(false)}>
            Cerrar
          </Button>
        </div>
        {msg && <p className="text-sm">{msg}</p>}

        {vista && (
          <div className="flex flex-col gap-2">
            <p className="text-sm">
              {vista.productos} productos coinciden; cambian {vista.cambios} precios.
              {vista.redondeo.paso > 0 &&
                ` Redondeo a $${formatPesosInput(vista.redondeo.paso)} ${MODO[vista.redondeo.modo]}.`}
              {vista.sinMargen > 0 &&
                ` ${vista.sinMargen} no tienen margen: cambia su costo pero no su precio.`}
            </p>
            {vista.muestra.length > 0 && (
              <div className="max-h-96 overflow-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-muted text-left">
                    <tr>
                      <th className="p-2 font-medium">Producto</th>
                      {base === 'costo' && <th className="p-2 text-right font-medium">Costo</th>}
                      <th className="p-2 text-right font-medium">Precio</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vista.muestra.map((c) => (
                      <tr key={`${c.productoId}-${c.sede ?? ''}`} className="border-t">
                        <td className="p-2">
                          {c.nombre}
                          {c.sede && <span className="text-muted-foreground"> · {c.sede}</span>}
                        </td>
                        {base === 'costo' && (
                          <td className="p-2 text-right tabular-nums">
                            {c.costoAnterior !== null && c.costoNuevo !== null
                              ? `${formatARS(c.costoAnterior)} → ${formatARS(c.costoNuevo)}`
                              : ''}
                          </td>
                        )}
                        <td className="p-2 text-right tabular-nums">
                          {c.precioAnterior === c.precioNuevo
                            ? formatARS(c.precioNuevo)
                            : `${formatARS(c.precioAnterior)} → ${formatARS(c.precioNuevo)}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {vista.cambios > vista.muestra.length && (
                  <p className="p-2 text-xs text-muted-foreground">
                    Se muestran {vista.muestra.length} de {vista.cambios}.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
