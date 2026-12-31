'use client'

import { formatARS, formatPesosInput, parsePesos, parsePorcentaje } from '@kiosco/shared'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api } from '@/lib/cliente'
import { avisarError, avisarExito, confirmar } from '@/lib/toast'

interface Resultado {
  productos: number
  cambios: number
  sinMargen: number
  propiosSinTocar: number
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
  const [modo, setModo] = useState<'porcentaje' | 'monto'>('porcentaje')
  const [destino, setDestino] = useState<'general' | 'sedes'>('general')
  const [preciosPropios, setPreciosPropios] = useState<'mantener' | 'aplicar' | 'quitar'>(
    'mantener',
  )
  const [sedesDestino, setSedesDestino] = useState<string[]>([])
  const [sedes, setSedes] = useState<{ id: string; nombre: string }[]>([])
  const [categorias, setCategorias] = useState<{ id: string; nombre: string }[]>([])
  const [proveedores, setProveedores] = useState<{ id: string; nombre: string }[]>([])
  const [vista, setVista] = useState<Resultado | null>(null)
  const [ocupado, setOcupado] = useState(false)

  useEffect(() => {
    if (!abierto) return
    void api<{ categorias: { id: string; nombre: string }[] }>('/api/categorias').then(
      (r) => setCategorias(r.categorias),
      () => undefined,
    )
    void api<{ sedes: { id: string; nombre: string }[] }>('/api/sedes').then(
      (r) => setSedes(r.sedes),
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
          Actualizar precios
        </Button>
      </div>
    )
  }

  const pedido = (confirmar: boolean) => {
    const valor = modo === 'porcentaje' ? parsePorcentaje(porcentaje) : parsePesos(porcentaje)
    if (valor === null || valor === 0) return null
    if (base === 'precio' && destino === 'sedes' && !sedesDestino.length) return null
    return {
      base,
      ...(modo === 'porcentaje' ? { porcentajeBps: sentido * valor } : { monto: sentido * valor }),
      destino:
        base === 'costo' || destino === 'general'
          ? { tipo: 'general' as const, preciosPropios }
          : { tipo: 'sedes' as const, sedeIds: sedesDestino },
      categoriaId: categoriaId || null,
      proveedorId: proveedorId || null,
      busqueda: busqueda.trim() || undefined,
      confirmar,
    }
  }

  async function enviar(confirmar: boolean) {
    const body = pedido(confirmar)
    if (!body) {
      return avisarError(
        destino === 'sedes' && !sedesDestino.length
          ? 'Elegí al menos una sede'
          : modo === 'porcentaje'
            ? 'Escribí un porcentaje (por ejemplo, 10 o 7,5)'
            : 'Escribí un monto (por ejemplo, 50)',
      )
    }
    setOcupado(true)
    try {
      const r = await api<Resultado>('/api/productos/precios', { body })
      if (confirmar) {
        avisarExito(
          `Listo: ${r.cambios} precios actualizados. Llegan a las cajas en la próxima sincronización.`,
        )
        setVista(null)
        alTerminar()
      } else {
        setVista(r)
      }
    } catch (e) {
      avisarError(e)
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
          Sube o baja por un porcentaje o un monto el precio de venta (o el costo: con margen, el
          precio lo sigue) de los productos que elijas. Primero se ve qué cambia; nada se guarda
          hasta confirmar.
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
            <Label htmlFor="ap-modo">Cómo</Label>
            <select
              id="ap-modo"
              className={selectCls}
              value={modo}
              onChange={(e) => cambiar(setModo)(e.target.value as 'porcentaje' | 'monto')}
            >
              <option value="porcentaje">Porcentaje</option>
              <option value="monto">Monto fijo ($)</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ap-pct">{modo === 'porcentaje' ? 'Porcentaje' : 'Monto'}</Label>
            <Input
              id="ap-pct"
              inputMode="decimal"
              placeholder={modo === 'porcentaje' ? '10' : '50'}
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
            <div className="flex flex-col gap-1">
              <Label htmlFor="ap-dest">Dónde</Label>
              <select
                id="ap-dest"
                className={selectCls}
                value={destino}
                onChange={(e) => cambiar(setDestino)(e.target.value as 'general' | 'sedes')}
              >
                <option value="general">Precio general</option>
                <option value="sedes">Precio propio de algunas sedes</option>
              </select>
            </div>
          )}
          {base === 'precio' && destino === 'general' && (
            <div className="flex flex-col gap-1 sm:col-span-2">
              <Label htmlFor="ap-propios">Sedes con precio propio</Label>
              <select
                id="ap-propios"
                className={selectCls}
                value={preciosPropios}
                onChange={(e) =>
                  cambiar(setPreciosPropios)(e.target.value as 'mantener' | 'aplicar' | 'quitar')
                }
              >
                <option value="mantener">Dejar su precio como está</option>
                <option value="aplicar">Aplicarles el mismo cambio</option>
                <option value="quitar">Quitarles el precio propio (usan el general)</option>
              </select>
            </div>
          )}
          {base === 'precio' && destino === 'sedes' && (
            <div className="flex flex-wrap items-center gap-3 sm:col-span-4">
              {sedes.map((sd) => (
                <label key={sd.id} className="flex items-center gap-1 text-sm">
                  <input
                    type="checkbox"
                    checked={sedesDestino.includes(sd.id)}
                    onChange={(e) =>
                      cambiar(setSedesDestino)(
                        e.target.checked
                          ? [...sedesDestino, sd.id]
                          : sedesDestino.filter((x) => x !== sd.id),
                      )
                    }
                  />
                  {sd.nombre}
                </label>
              ))}
              <span className="text-xs text-muted-foreground">
                Se escribe como precio propio de esas sedes (sobre su precio propio, o el general si
                no tienen).
              </span>
            </div>
          )}
        </div>

        <div className="flex gap-2">
          <Button variant="outline" disabled={ocupado} onClick={() => void enviar(false)}>
            Ver qué cambia
          </Button>
          <Button
            disabled={ocupado || !vista || vista.cambios === 0}
            onClick={async () => {
              if (
                vista &&
                (await confirmar(`Se actualizan ${vista.cambios} precios. ¿Confirmás?`, {
                  tono: 'normal',
                }))
              ) {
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

        {vista && (
          <div className="flex flex-col gap-2">
            <p className="text-sm">
              {vista.productos} productos coinciden; cambian {vista.cambios} precios.
              {vista.redondeo.paso > 0 &&
                ` Redondeo a $${formatPesosInput(vista.redondeo.paso)} ${MODO[vista.redondeo.modo]}.`}
              {vista.propiosSinTocar > 0 &&
                ` ${vista.propiosSinTocar} precios propios de sede quedan como están.`}
              {vista.sinMargen > 0 &&
                ` ${vista.sinMargen} no tienen margen: cambia su costo pero no su precio.`}
            </p>
            {vista.muestra.length > 0 && (
              <div className="max-h-96 overflow-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-muted text-left">
                    <tr>
                      <th className="p-2 text-note font-medium text-muted-foreground">Producto</th>
                      {base === 'costo' && (
                        <th className="p-2 text-right text-note font-medium text-muted-foreground">
                          Costo
                        </th>
                      )}
                      <th className="p-2 text-right text-note font-medium text-muted-foreground">
                        Precio
                      </th>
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
