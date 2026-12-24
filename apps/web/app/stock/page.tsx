'use client'

import { escribirCsv, formatCantidad, parseCantidad, type UnidadVenta } from '@kiosco/shared'
import { useCallback, useEffect, useState } from 'react'
import { useMe } from '@/components/panel/encabezado'
import { Shell } from '@/components/panel/shell'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, mensajeDeError } from '@/lib/cliente'

interface Ajuste {
  productoId: string
  nombre: string
  sedeId: string
  sedeNombre: string
  unidadVenta: UnidadVenta
  actual: number
}

interface StockEnSede {
  sedeId: string
  stock: number
  minimo: number
  faltante: boolean
}

interface Existencias {
  sedes: { id: string; nombre: string }[]
  productos: {
    id: string
    nombre: string
    proveedor: string | null
    unidadVenta: 'unidad' | 'kg'
    sedes: StockEnSede[]
  }[]
  total: number
  faltantes: number
  limite: number
}

const selectCls = 'h-9 rounded-md border border-input bg-transparent px-2 text-sm'

/** Thousandths as a plain number for the CSV (no unit). */
const cantidadCsv = (v: number, u: 'unidad' | 'kg') => formatCantidad(v, u).replace(/\s*kg$/, '')

function descargarCsv(r: Existencias) {
  const filas: string[][] = [
    [
      'Producto',
      'Proveedor',
      ...r.sedes.flatMap((s) => [`${s.nombre} stock`, `${s.nombre} mínimo`]),
    ],
    ...r.productos.map((p) => [
      p.nombre,
      p.proveedor ?? '',
      ...r.sedes.flatMap((s) => {
        const x = p.sedes.find((y) => y.sedeId === s.id)
        return x
          ? [cantidadCsv(x.stock, p.unidadVenta), cantidadCsv(x.minimo, p.unidadVenta)]
          : ['', '']
      }),
    ]),
  ]
  const url = URL.createObjectURL(
    new Blob([escribirCsv(filas)], { type: 'text/csv;charset=utf-8' }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = 'stock.csv'
  a.click()
  URL.revokeObjectURL(url)
}

export default function StockPage() {
  const { me, error } = useMe()
  const [busqueda, setBusqueda] = useState('')
  const [proveedorId, setProveedorId] = useState('')
  const [soloFaltantes, setSoloFaltantes] = useState(true)
  const [proveedores, setProveedores] = useState<{ id: string; nombre: string }[]>([])
  const [r, setR] = useState<Existencias | null>(null)
  const [errorLista, setErrorLista] = useState<string | null>(null)
  const [ajuste, setAjuste] = useState<Ajuste | null>(null)

  const cargar = useCallback(async (b: string, prov: string, faltantes: boolean) => {
    try {
      const q = new URLSearchParams({ busqueda: b })
      if (prov) q.set('proveedorId', prov)
      if (faltantes) q.set('faltantes', '1')
      setR(await api<Existencias>(`/api/existencias?${q.toString()}`))
      setErrorLista(null)
    } catch (e) {
      setErrorLista(mensajeDeError(e))
    }
  }, [])

  useEffect(() => {
    if (!me) return
    const t = setTimeout(() => void cargar(busqueda, proveedorId, soloFaltantes), 250)
    return () => clearTimeout(t)
  }, [me, busqueda, proveedorId, soloFaltantes, cargar])

  useEffect(() => {
    if (!me) return
    void api<{ proveedores: { id: string; nombre: string }[] }>('/api/proveedores').then(
      (x) => setProveedores(x.proveedores),
      () => undefined,
    )
  }, [me])

  if (error) return <p className="p-6 text-destructive">{error}</p>
  if (!me) return <p className="p-6 text-muted-foreground">Cargando…</p>

  const puedeAjustar = me.permisos.includes('stock.gestionar')

  return (
    <Shell me={me} titulo="Stock">
      {ajuste && (
        <AjustarStock
          ajuste={ajuste}
          onCerrar={() => setAjuste(null)}
          onHecho={() => {
            setAjuste(null)
            void cargar(busqueda, proveedorId, soloFaltantes)
          }}
        />
      )}
      <Card>
        <CardHeader>
          <CardTitle>Stock por sede</CardTitle>
          <CardDescription>
            Lo que hay en cada sede, según lo que registraron las cajas (ventas, recepciones y
            ajustes). Un producto falta cuando está en su mínimo o debajo; cada sede puede tener su
            propio mínimo. Solo productos activos que controlan stock.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={soloFaltantes}
                onChange={(e) => setSoloFaltantes(e.target.checked)}
              />
              Solo faltantes
            </label>
            <select
              aria-label="Proveedor"
              className={selectCls}
              value={proveedorId}
              onChange={(e) => setProveedorId(e.target.value)}
            >
              <option value="">Todos los proveedores</option>
              {proveedores.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre}
                </option>
              ))}
            </select>
            <Input
              className="max-w-xs"
              placeholder="Buscar por nombre"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />
            {r && r.productos.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="ml-auto"
                onClick={() => descargarCsv(r)}
              >
                Descargar CSV
              </Button>
            )}
          </div>
          {errorLista && <p className="text-sm text-destructive">{errorLista}</p>}
          {r && (
            <p className="text-sm text-muted-foreground">
              {r.faltantes === 0
                ? 'No falta nada.'
                : `${r.faltantes} ${r.faltantes === 1 ? 'producto falta' : 'productos faltan'} en alguna sede.`}
              {!soloFaltantes &&
                r.total > r.limite &&
                ` Se muestran los primeros ${r.limite} de ${r.total}: buscá para ver otros.`}
            </p>
          )}
          {r && r.productos.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Producto</th>
                    {r.sedes.map((s) => (
                      <th key={s.id} className="py-2 pr-3 text-right font-medium">
                        {s.nombre}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {r.productos.map((p) => (
                    <tr key={p.id} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        {p.nombre}
                        {p.proveedor && (
                          <span className="ml-2 text-xs text-muted-foreground">{p.proveedor}</span>
                        )}
                      </td>
                      {r.sedes.map((s) => {
                        const x = p.sedes.find((y) => y.sedeId === s.id)
                        if (!x) {
                          return (
                            <td key={s.id} className="py-2 pr-3 text-right text-muted-foreground">
                              no se vende
                            </td>
                          )
                        }
                        const valor = (
                          <>
                            <span className={x.faltante ? 'font-medium text-destructive' : ''}>
                              {formatCantidad(x.stock, p.unidadVenta)}
                            </span>
                            {x.minimo > 0 && (
                              <span className="ml-1 text-xs text-muted-foreground">
                                / mín. {formatCantidad(x.minimo, p.unidadVenta)}
                              </span>
                            )}
                            {x.faltante && (
                              <Badge variant="destructive" className="ml-2">
                                falta
                              </Badge>
                            )}
                          </>
                        )
                        return (
                          <td key={s.id} className="py-2 pr-3 text-right tabular-nums">
                            {puedeAjustar ? (
                              <button
                                type="button"
                                className="rounded px-1 underline-offset-2 hover:bg-accent hover:underline"
                                title="Ajustar stock"
                                onClick={() =>
                                  setAjuste({
                                    productoId: p.id,
                                    nombre: p.nombre,
                                    sedeId: s.id,
                                    sedeNombre: s.nombre,
                                    unidadVenta: p.unidadVenta,
                                    actual: x.stock,
                                  })
                                }
                              >
                                {valor}
                              </button>
                            ) : (
                              valor
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </Shell>
  )
}

function AjustarStock({
  ajuste,
  onCerrar,
  onHecho,
}: {
  ajuste: Ajuste
  onCerrar: () => void
  onHecho: () => void
}) {
  const [cantidad, setCantidad] = useState(formatCantidad(ajuste.actual, ajuste.unidadVenta))
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  async function guardar() {
    setError(null)
    const nueva = parseCantidad(cantidad, ajuste.unidadVenta)
    if (nueva === null || nueva < 0) return setError('Cantidad inválida')
    if (!motivo.trim()) return setError('Ingresá el motivo del ajuste')
    setEnviando(true)
    try {
      await api('/api/existencias/ajuste', {
        body: {
          productoId: ajuste.productoId,
          sedeId: ajuste.sedeId,
          cantidadNueva: nueva,
          motivo: motivo.trim(),
        },
      })
      onHecho()
    } catch (e) {
      setError(mensajeDeError(e))
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Ajustar stock</CardTitle>
        <CardDescription>
          {ajuste.nombre} · {ajuste.sedeNombre} · actual:{' '}
          {formatCantidad(ajuste.actual, ajuste.unidadVenta)}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="aj-cantidad">Stock real</Label>
          <Input
            id="aj-cantidad"
            inputMode="decimal"
            className="w-32"
            value={cantidad}
            onChange={(e) => setCantidad(e.target.value)}
          />
        </div>
        <div className="flex flex-1 flex-col gap-1">
          <Label htmlFor="aj-motivo">Motivo</Label>
          <Input
            id="aj-motivo"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            placeholder="Conteo, rotura, vencimiento…"
          />
        </div>
        <Button onClick={() => void guardar()} disabled={enviando}>
          Guardar ajuste
        </Button>
        <Button variant="ghost" onClick={onCerrar}>
          Cancelar
        </Button>
        {error && <p className="w-full text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  )
}
