'use client'

import {
  formatARS,
  formatCantidad,
  parseCantidad,
  parsePesos,
  subtotalItem,
  type EstadoEnvio,
  type UnidadVenta,
} from '@kiosco/shared'
import { useCallback, useEffect, useState } from 'react'
import { useMe } from '@/components/panel/encabezado'
import { Shell } from '@/components/panel/shell'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, mensajeDeError } from '@/lib/cliente'

interface Sede {
  id: string
  nombre: string
}
interface ProductoBuscado {
  id: string
  nombre: string
  costo: number
  unidadVenta: UnidadVenta
  codigos: string[]
}
interface Envio {
  id: string
  numero: number
  sede: string
  estado: EstadoEnvio
  creadoEn: string
  recibidoEn: string | null
  recibidoPor: string | null
  compraId: string | null
  notas: string | null
  items: { productoId: string; producto: string; enviado: number; recibido: number | null }[]
}
interface Compra {
  id: string
  fecha: string
  proveedor: string | null
  numeroComprobante: string | null
  total: number
  items: number
  anulada: boolean
}

const hoy = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** Thousandths → "12" or "0,25" (envío items carry no unit). */
const cant = (m: number) => (m / 1000).toLocaleString('es-AR', { maximumFractionDigits: 3 })
const fecha = (iso: string) => new Date(iso).toLocaleString('es-AR')
const ESTADO_LABEL: Record<EstadoEnvio, string> = {
  pendiente: 'Pendiente',
  recibido: 'Recibido',
  anulado: 'Anulado',
}

export default function ComprasPage() {
  const { me, error } = useMe()
  const [sedes, setSedes] = useState<Sede[]>([])
  const [envios, setEnvios] = useState<Envio[] | null>(null)
  const [compras, setCompras] = useState<Compra[] | null>(null)
  const [errorLista, setErrorLista] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    try {
      const [s, e, c] = await Promise.all([
        api<{ sedes: Sede[] }>('/api/sedes'),
        api<{ envios: Envio[] }>('/api/envios'),
        api<{ compras: Compra[] }>('/api/compras'),
      ])
      setSedes(s.sedes)
      setEnvios(e.envios)
      setCompras(c.compras)
    } catch (e) {
      setErrorLista(mensajeDeError(e))
    }
  }, [])

  useEffect(() => {
    if (!me) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void cargar()
  }, [me, cargar])

  async function anular(c: Compra) {
    if (
      !window.confirm(
        `¿Anular la compra ${c.numeroComprobante ?? `del ${c.fecha.split('-').reverse().join('/')}`}?\n\nSe cancelan los envíos pendientes y se descuenta de cada sede el stock que ya se había recibido. No se puede deshacer.`,
      )
    ) {
      return
    }
    try {
      await api(`/api/compras/${c.id}/anular`, { method: 'POST' })
      await cargar()
    } catch (e) {
      setErrorLista(mensajeDeError(e))
    }
  }

  if (error) return <p className="p-6 text-destructive">{error}</p>
  if (!me) return <p className="p-6 text-muted-foreground">Cargando…</p>
  if (!me.permisos.includes('compras.gestionar')) {
    return (
      <Shell me={me} titulo="Compras y envíos">
        <p className="text-sm text-muted-foreground">
          Las compras y los envíos los gestionan el dueño y el administrador.
        </p>
      </Shell>
    )
  }

  return (
    <Shell me={me} titulo="Compras y envíos">
      {errorLista && <p className="text-sm text-destructive">{errorLista}</p>}
      <NuevaCompra sedes={sedes} alGuardar={cargar} />
      <EnvioManual sedes={sedes} alGuardar={cargar} />
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">Envíos</h2>
        <p className="text-sm text-muted-foreground">
          El stock entra a la sede cuando una de sus cajas recibe el envío (menú Envíos de la caja).
        </p>
        {envios?.length === 0 && <p className="text-sm text-muted-foreground">Sin envíos.</p>}
        {envios?.map((e) => (
          <EnvioCard key={e.id} envio={e} alCambiar={cargar} />
        ))}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">Compras</h2>
        {compras?.length === 0 && <p className="text-sm text-muted-foreground">Sin compras.</p>}
        {compras && compras.length > 0 && (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th className="p-2 font-medium">Fecha</th>
                  <th className="p-2 font-medium">Proveedor</th>
                  <th className="p-2 font-medium">Comprobante</th>
                  <th className="p-2 text-right font-medium">Productos</th>
                  <th className="p-2 text-right font-medium">Total</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {compras.map((c) => (
                  <tr key={c.id} className={`border-t ${c.anulada ? 'text-muted-foreground' : ''}`}>
                    <td className="p-2">{c.fecha.split('-').reverse().join('/')}</td>
                    <td className="p-2">{c.proveedor ?? '—'}</td>
                    <td className="p-2">
                      {c.numeroComprobante ?? '—'}
                      {c.anulada && (
                        <Badge variant="outline" className="ml-2">
                          anulada
                        </Badge>
                      )}
                    </td>
                    <td className="p-2 text-right tabular-nums">{c.items}</td>
                    <td className="p-2 text-right tabular-nums">{formatARS(c.total)}</td>
                    <td className="p-2 text-right">
                      {!c.anulada && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive"
                          onClick={() => void anular(c)}
                        >
                          Anular
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </Shell>
  )
}

function EnvioCard({ envio: e, alCambiar }: { envio: Envio; alCambiar: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null)
  async function anular() {
    if (!window.confirm(`¿Anular el envío ${e.numero}?`)) return
    try {
      await api(`/api/envios/${e.id}/anular`, { body: {} })
      await alCambiar()
    } catch (err) {
      setError(mensajeDeError(err))
    }
  }
  const diferencias = e.items.filter((i) => i.recibido !== null && i.recibido !== i.enviado)
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          Envío {e.numero} → {e.sede}
          <Badge
            variant={
              e.estado === 'pendiente'
                ? 'outline'
                : e.estado === 'recibido'
                  ? 'default'
                  : 'secondary'
            }
          >
            {ESTADO_LABEL[e.estado]}
          </Badge>
          {diferencias.length > 0 && <Badge variant="destructive">con diferencias</Badge>}
          {e.compraId === null && <Badge variant="secondary">manual</Badge>}
        </CardTitle>
        <CardDescription>
          Creado {fecha(e.creadoEn)}
          {e.recibidoEn &&
            ` · recibido ${fecha(e.recibidoEn)}${e.recibidoPor ? ` por ${e.recibidoPor}` : ''}`}
          {e.notas && ` · ${e.notas}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="py-1 font-normal">Producto</th>
              <th className="py-1 text-right font-normal">Enviado</th>
              <th className="py-1 text-right font-normal">Recibido</th>
            </tr>
          </thead>
          <tbody>
            {e.items.map((i) => (
              <tr
                key={i.productoId}
                className={
                  i.recibido !== null && i.recibido !== i.enviado ? 'text-destructive' : ''
                }
              >
                <td className="py-1">{i.producto}</td>
                <td className="py-1 text-right tabular-nums">{cant(i.enviado)}</td>
                <td className="py-1 text-right tabular-nums">
                  {i.recibido === null ? '—' : cant(i.recibido)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {e.estado === 'pendiente' && (
          <Button size="sm" variant="outline" className="self-start" onClick={() => void anular()}>
            Anular
          </Button>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  )
}

/** Product search for the forms: type a name or a code, pick one. */
function BuscarProducto({ alElegir }: { alElegir: (p: ProductoBuscado) => void }) {
  const [texto, setTexto] = useState('')
  const [resultados, setResultados] = useState<ProductoBuscado[]>([])
  useEffect(() => {
    if (texto.trim().length < 1) return
    const t = setTimeout(() => {
      api<{ productos: ProductoBuscado[] }>(`/api/productos?busqueda=${encodeURIComponent(texto)}`)
        .then((r) => setResultados(r.productos.slice(0, 8)))
        .catch(() => setResultados([]))
    }, 250)
    return () => clearTimeout(t)
  }, [texto])
  return (
    <div className="relative">
      <Input
        placeholder="Agregar producto: nombre o código"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
      />
      {texto.trim() && resultados.length > 0 && (
        <ul className="absolute z-10 mt-1 w-full rounded-md border bg-background shadow">
          {resultados.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="w-full px-3 py-1.5 text-left text-sm hover:bg-muted"
                onClick={() => {
                  alElegir(p)
                  setTexto('')
                  setResultados([])
                }}
              >
                {p.nombre}{' '}
                <span className="text-xs text-muted-foreground">{p.codigos.join(' · ')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

interface FilaCompra {
  producto: ProductoBuscado
  cantidad: string
  costo: string
  reparto: Record<string, string>
}

function NuevaCompra({ sedes, alGuardar }: { sedes: Sede[]; alGuardar: () => Promise<void> }) {
  const [proveedores, setProveedores] = useState<{ id: string; nombre: string }[]>([])
  const [proveedorId, setProveedorId] = useState('')
  const [comprobante, setComprobante] = useState('')
  const [dia, setDia] = useState(hoy)
  const [filas, setFilas] = useState<FilaCompra[]>([])
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  useEffect(() => {
    api<{ proveedores: { id: string; nombre: string }[] }>('/api/proveedores')
      .then((r) => setProveedores(r.proveedores))
      .catch(() => {})
  }, [])

  const cambiar = (i: number, f: Partial<FilaCompra>) =>
    setFilas((fs) => fs.map((x, j) => (j === i ? { ...x, ...f } : x)))

  const leidas = filas.map((f) => {
    const cantidad = parseCantidad(f.cantidad, f.producto.unidadVenta)
    const costo = f.costo.trim() === '' ? null : parsePesos(f.costo)
    const reparto = sedes.map((s) => ({
      sedeId: s.id,
      cantidad: f.reparto[s.id]?.trim()
        ? parseCantidad(f.reparto[s.id]!, f.producto.unidadVenta)
        : 0,
    }))
    const repartido = reparto.reduce((a, r) => a + (r.cantidad ?? 0), 0)
    return { f, cantidad, costo, reparto, repartido }
  })
  const total = leidas.reduce(
    (a, l) => a + (l.cantidad && l.costo !== null ? subtotalItem(l.cantidad, l.costo) : 0),
    0,
  )

  async function guardar() {
    setError(null)
    setOk(null)
    const mal = leidas.find(
      (l) => !l.cantidad || l.costo === null || l.reparto.some((r) => r.cantidad === null),
    )
    if (mal) return setError(`Revisá cantidad, costo y reparto de ${mal.f.producto.nombre}`)
    const pasado = leidas.find((l) => l.repartido > (l.cantidad ?? 0))
    if (pasado) return setError(`En ${pasado.f.producto.nombre} se reparte más de lo comprado`)
    setEnviando(true)
    try {
      const r = await api<{ envios: number[] }>('/api/compras', {
        body: {
          proveedorId: proveedorId || null,
          proveedorNuevo: null,
          numeroComprobante: comprobante.trim() || null,
          fecha: dia,
          notas: null,
          items: leidas.map((l) => ({
            productoId: l.f.producto.id,
            cantidad: l.cantidad,
            costoUnitario: l.costo,
            reparto: l.reparto
              .filter((r) => r.cantidad)
              .map((r) => ({ sedeId: r.sedeId, cantidad: r.cantidad })),
          })),
        },
      })
      setFilas([])
      setComprobante('')
      setOk(
        r.envios.length
          ? `Compra registrada. Envíos generados: ${r.envios.map((n) => `#${n}`).join(', ')}.`
          : 'Compra registrada (sin envíos: no se repartió a ninguna sede).',
      )
      await alGuardar()
    } catch (e) {
      setError(mensajeDeError(e))
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Nueva compra</CardTitle>
        <CardDescription>
          Actualiza el costo de cada producto y genera un envío por sede con lo que le repartas. Lo
          que no se reparte queda &quot;sin asignar&quot;.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-2">
            <Label htmlFor="proveedor">Proveedor</Label>
            <select
              id="proveedor"
              className="h-9 rounded-md border bg-transparent px-3 text-sm"
              value={proveedorId}
              onChange={(e) => setProveedorId(e.target.value)}
            >
              <option value="">— Sin proveedor —</option>
              {proveedores.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre}
                </option>
              ))}
            </select>
            {proveedores.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Cargá proveedores en la sección Proveedores.
              </p>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="comprobante">Comprobante</Label>
            <Input
              id="comprobante"
              value={comprobante}
              onChange={(e) => setComprobante(e.target.value)}
              placeholder="A-0001-00001234"
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="fecha">Fecha</Label>
            <Input id="fecha" type="date" value={dia} onChange={(e) => setDia(e.target.value)} />
          </div>
        </div>
        <BuscarProducto
          alElegir={(p) =>
            setFilas((fs) =>
              fs.some((f) => f.producto.id === p.id)
                ? fs
                : [
                    ...fs,
                    {
                      producto: p,
                      cantidad: '',
                      costo: p.costo ? String(p.costo / 100).replace('.', ',') : '',
                      reparto: {},
                    },
                  ],
            )
          }
        />
        {filas.length > 0 && (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th className="p-2 font-medium">Producto</th>
                  <th className="p-2 font-medium">Cantidad</th>
                  <th className="p-2 font-medium">Costo unit.</th>
                  {sedes.map((s) => (
                    <th key={s.id} className="p-2 font-medium">
                      → {s.nombre}
                    </th>
                  ))}
                  <th className="p-2 font-medium">Sin asignar</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {leidas.map((l, i) => (
                  <tr key={l.f.producto.id} className="border-t">
                    <td className="p-2">{l.f.producto.nombre}</td>
                    <td className="p-2">
                      <Input
                        className="w-20"
                        value={l.f.cantidad}
                        onChange={(e) => cambiar(i, { cantidad: e.target.value })}
                      />
                    </td>
                    <td className="p-2">
                      <Input
                        className="w-24"
                        value={l.f.costo}
                        onChange={(e) => cambiar(i, { costo: e.target.value })}
                      />
                    </td>
                    {sedes.map((s) => (
                      <td key={s.id} className="p-2">
                        <Input
                          className="w-20"
                          value={l.f.reparto[s.id] ?? ''}
                          onChange={(e) =>
                            cambiar(i, { reparto: { ...l.f.reparto, [s.id]: e.target.value } })
                          }
                        />
                      </td>
                    ))}
                    <td
                      className={`p-2 tabular-nums ${l.repartido > (l.cantidad ?? 0) ? 'text-destructive' : ''}`}
                    >
                      {l.cantidad
                        ? formatCantidad(l.cantidad - l.repartido, l.f.producto.unidadVenta)
                        : '—'}
                    </td>
                    <td className="p-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setFilas((fs) => fs.filter((_, j) => j !== i))}
                      >
                        Quitar
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex items-center gap-4">
          <Button disabled={enviando || filas.length === 0} onClick={() => void guardar()}>
            Registrar compra
          </Button>
          {filas.length > 0 && <span className="text-sm">Total: {formatARS(total)}</span>}
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {ok && <p className="text-sm text-green-700">{ok}</p>}
      </CardContent>
    </Card>
  )
}

function EnvioManual({ sedes, alGuardar }: { sedes: Sede[]; alGuardar: () => Promise<void> }) {
  const [sedeId, setSedeId] = useState('')
  const [notas, setNotas] = useState('')
  const [filas, setFilas] = useState<{ producto: ProductoBuscado; cantidad: string }[]>([])
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)

  async function guardar() {
    setError(null)
    setOk(null)
    if (!sedeId) return setError('Elegí la sede')
    const items = filas.map((f) => ({
      f,
      cantidad: parseCantidad(f.cantidad, f.producto.unidadVenta),
    }))
    const mal = items.find((i) => !i.cantidad)
    if (mal) return setError(`Cantidad inválida en ${mal.f.producto.nombre}`)
    try {
      const r = await api<{ numero: number }>('/api/envios', {
        body: {
          sedeId,
          notas: notas.trim() || null,
          items: items.map((i) => ({ productoId: i.f.producto.id, cantidad: i.cantidad })),
        },
      })
      setFilas([])
      setNotas('')
      setOk(`Envío ${r.numero} creado.`)
      await alGuardar()
    } catch (e) {
      setError(mensajeDeError(e))
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Envío sin compra</CardTitle>
        <CardDescription>Mercadería que ya tenías y mandás a una sede.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <select
            className="h-9 rounded-md border bg-transparent px-3 text-sm"
            value={sedeId}
            onChange={(e) => setSedeId(e.target.value)}
          >
            <option value="">Elegí la sede</option>
            {sedes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nombre}
              </option>
            ))}
          </select>
          <Input
            placeholder="Notas (opcional)"
            value={notas}
            onChange={(e) => setNotas(e.target.value)}
          />
        </div>
        <BuscarProducto
          alElegir={(p) =>
            setFilas((fs) =>
              fs.some((f) => f.producto.id === p.id) ? fs : [...fs, { producto: p, cantidad: '' }],
            )
          }
        />
        {filas.map((f, i) => (
          <div key={f.producto.id} className="flex items-center gap-2 text-sm">
            <span className="flex-1">{f.producto.nombre}</span>
            <Input
              className="w-24"
              placeholder="Cantidad"
              value={f.cantidad}
              onChange={(e) =>
                setFilas((fs) =>
                  fs.map((x, j) => (j === i ? { ...x, cantidad: e.target.value } : x)),
                )
              }
            />
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setFilas((fs) => fs.filter((_, j) => j !== i))}
            >
              Quitar
            </Button>
          </div>
        ))}
        <Button className="self-start" disabled={filas.length === 0} onClick={() => void guardar()}>
          Crear envío
        </Button>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {ok && <p className="text-sm text-green-700">{ok}</p>}
      </CardContent>
    </Card>
  )
}
