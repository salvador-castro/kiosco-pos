'use client'

import { formatARS, parsePesos, type ErrorFila } from '@kiosco/shared'
import { ChevronDown, ChevronRight, Download, Pencil, Plus } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { ActualizarPrecios } from '@/components/panel/actualizar-precios'
import { EditarProducto } from '@/components/panel/editar-producto'
import { useMe } from '@/components/panel/encabezado'
import { Shell } from '@/components/panel/shell'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, mensajeDeError } from '@/lib/cliente'

const CSV_MODELO = [
  'nombre,codigo,precio,costo,margen,categoria,proveedor,iva,unidad,stock,stock_minimo',
  'Agua mineral 500ml,7791234567890,800,500,,Bebidas,Coca-Cola,21,unidad,24,6',
  'Pan lactal,,1200,,,Panificados,,21,unidad,,',
].join('\n')

/** Downloads a sample CSV so the user sees the expected columns. */
function descargarModelo() {
  const blob = new Blob(['\uFEFF' + CSV_MODELO], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'modelo-productos.csv'
  a.click()
  URL.revokeObjectURL(url)
}

interface Producto {
  id: string
  nombre: string
  codigos: string[]
  categoria: string | null
  precioVenta: number
  activo: boolean
  revisionPendiente: boolean
}

interface Resultado {
  validas: number
  errores: ErrorFila[]
  errorArchivo: string | null
  categoriasNuevas: string[]
  proveedoresNuevos: string[]
  codigosDescartados: string[]
  creados: number
}

/** Downloads the catalog CSV (same session cookie; the page stays). */
async function exportar() {
  const res = await fetch('/api/productos/exportar', {
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!res.ok) throw new Error('No se pudo exportar el catálogo')
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement('a')
  a.href = url
  a.download =
    /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'productos.csv'
  a.click()
  URL.revokeObjectURL(url)
}

export default function ProductosPage() {
  const { me, error } = useMe()
  const [busqueda, setBusqueda] = useState('')
  const [productos, setProductos] = useState<Producto[] | null>(null)
  const [errorLista, setErrorLista] = useState<string | null>(null)
  const [editando, setEditando] = useState<string | null>(null)

  const [pendientes, setPendientes] = useState(false)
  const [creando, setCreando] = useState(false)
  const [pagina, setPagina] = useState(0)
  const [total, setTotal] = useState(0)
  const [porPagina, setPorPagina] = useState(50)
  const cargar = useCallback(async (b: string, soloPendientes = false, p = 0) => {
    try {
      const r = await api<{
        productos: Producto[]
        total: number
        porPagina: number
      }>(
        `/api/productos?busqueda=${encodeURIComponent(b)}${
          soloPendientes ? '&pendientes=1' : ''
        }&pagina=${p}`,
      )
      setProductos(r.productos)
      setTotal(r.total)
      setPorPagina(r.porPagina)
      setErrorLista(null)
    } catch (e) {
      setErrorLista(mensajeDeError(e))
    }
  }, [])

  useEffect(() => {
    const t = setTimeout(() => void cargar(busqueda, pendientes, pagina), 250)
    return () => clearTimeout(t)
  }, [busqueda, pendientes, pagina, cargar])

  if (error) return <p className="p-6 text-destructive">{error}</p>
  if (!me) return <p className="p-6 text-muted-foreground">Cargando…</p>
  const importa = me.permisos.includes('productos.precio_general')
  const masiva = me.permisos.includes('precios.actualizacion_masiva')

  return (
    <Shell me={me} titulo="Productos">
      {importa && <Importar alTerminar={() => void cargar(busqueda, pendientes)} />}
      {masiva && <ActualizarPrecios alTerminar={() => void cargar(busqueda, pendientes)} />}
      {importa && creando && (
        <Dialog open onOpenChange={(o) => !o && setCreando(false)}>
          <DialogContent className="max-w-3xl border-0 bg-transparent p-0 shadow-none">
            <DialogTitle className="sr-only">Nuevo producto</DialogTitle>
            <NuevoProducto
              onCerrar={() => setCreando(false)}
              onCreado={() => {
                setCreando(false)
                setPagina(0)
                setBusqueda('')
                void cargar('', pendientes, 0)
              }}
            />
          </DialogContent>
        </Dialog>
      )}
      {editando && (
        <Dialog open onOpenChange={(o) => !o && setEditando(null)}>
          <DialogContent className="max-w-3xl border-0 bg-transparent p-0 shadow-none">
            <DialogTitle className="sr-only">Editar producto</DialogTitle>
            <EditarProducto
              key={editando}
              id={editando}
              onCerrar={() => setEditando(null)}
              onGuardado={() => {
                setEditando(null)
                void cargar(busqueda, pendientes)
              }}
            />
          </DialogContent>
        </Dialog>
      )}
      <section className="flex flex-col gap-3">
        <div className="flex items-end justify-between gap-4">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-medium">Catálogo</h2>
            {importa && (
              <Button size="sm" onClick={() => setCreando((v) => !v)}>
                <Plus className="size-4" />
                Nuevo producto
              </Button>
            )}
            <button
              type="button"
              className="text-sm text-muted-foreground underline-offset-2 hover:underline"
              onClick={() =>
                void exportar().catch((e: unknown) => setErrorLista(mensajeDeError(e)))
              }
            >
              Exportar a Excel (CSV)
            </button>
          </div>
          <label className="ml-auto flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={pendientes}
              onChange={(e) => {
                setPagina(0)
                setPendientes(e.target.checked)
              }}
            />
            Pendientes de revisión
          </label>
          <Input
            className="max-w-xs"
            placeholder="Buscar por nombre o código"
            value={busqueda}
            onChange={(e) => {
              setPagina(0)
              setBusqueda(e.target.value)
            }}
          />
        </div>
        {errorLista && <p className="text-sm text-destructive">{errorLista}</p>}
        {productos && productos.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {busqueda ? 'No hay productos con esa búsqueda.' : 'Todavía no hay productos.'}
          </p>
        )}
        {productos && productos.length > 0 && (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th className="p-2 font-medium">Código</th>
                  <th className="p-2 font-medium">Producto</th>
                  <th className="p-2 text-right font-medium">Precio</th>
                  {importa && <th className="w-16 p-2 text-right font-medium">Acción</th>}
                </tr>
              </thead>
              <tbody>
                {productos.map((p) => (
                  <tr key={p.id} className="border-t">
                    <td className="p-2 font-mono text-xs">{p.codigos.join(' · ')}</td>
                    <td className="p-2">
                      {p.nombre} {!p.activo && <Badge variant="outline">inactivo</Badge>}
                      {p.revisionPendiente && <Badge variant="secondary">a revisar</Badge>}
                    </td>
                    <td className="p-2 text-right tabular-nums">{formatARS(p.precioVenta)}</td>
                    {importa && (
                      <td className="p-2 text-right">
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Editar ${p.nombre}`}
                          onClick={() => {
                            setEditando(p.id)
                            window.scrollTo({ top: 0, behavior: 'smooth' })
                          }}
                        >
                          <Pencil className="size-4" />
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {total > 0 && (
          <div className="flex items-center justify-between gap-4 text-sm text-muted-foreground">
            <span>
              {pagina * porPagina + 1}–{Math.min(total, (pagina + 1) * porPagina)} de {total}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={pagina === 0}
                onClick={() => setPagina((p) => Math.max(0, p - 1))}
              >
                Anterior
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={(pagina + 1) * porPagina >= total}
                onClick={() => setPagina((p) => p + 1)}
              >
                Siguiente
              </Button>
            </div>
          </div>
        )}
      </section>
    </Shell>
  )
}

function Importar({ alTerminar }: { alTerminar: () => void }) {
  const [csv, setCsv] = useState<string | null>(null)
  const [archivo, setArchivo] = useState('')
  const [sedes, setSedes] = useState<{ id: string; nombre: string }[]>([])
  const [sedeId, setSedeId] = useState('')
  const [resultado, setResultado] = useState<Resultado | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [abierto, setAbierto] = useState(false)

  useEffect(() => {
    api<{ sedes: { id: string; nombre: string }[] }>('/api/sedes')
      .then((r) => setSedes(r.sedes))
      .catch(() => {})
  }, [])

  async function enviar(texto: string, confirmar: boolean) {
    setEnviando(true)
    setError(null)
    try {
      const r = await api<Resultado>('/api/productos/importar', {
        body: { csv: texto, sedeId: sedeId || null, confirmar },
      })
      setResultado(r)
      if (confirmar && r.creados) alTerminar()
    } catch (e) {
      setError(mensajeDeError(e))
    } finally {
      setEnviando(false)
    }
  }

  async function elegir(f: File | undefined) {
    setResultado(null)
    if (!f) return
    // Excel exports CSV as Windows-1252 unless saved as "CSV UTF-8": detect broken UTF-8.
    const bytes = new Uint8Array(await f.arrayBuffer())
    let texto = new TextDecoder('utf-8').decode(bytes)
    if (texto.includes('\uFFFD')) texto = new TextDecoder('windows-1252').decode(bytes)
    setArchivo(f.name)
    setCsv(texto)
    await enviar(texto, false)
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            className="flex items-center gap-2 text-left"
            onClick={() => setAbierto((v) => !v)}
            aria-expanded={abierto}
          >
            {abierto ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            <CardTitle>Importar productos (CSV)</CardTitle>
          </button>
          <Button type="button" size="sm" variant="outline" onClick={descargarModelo}>
            <Download className="size-4" /> Descargar modelo
          </Button>
        </div>
        {abierto && (
          <CardDescription>
            Columnas: <b>nombre</b>, <b>codigo</b> (varios separados por espacio), <b>precio</b> (o
            costo y margen), y opcionales categoria, proveedor, iva, unidad (unidad o kg), stock
            inicial y stock minimo. Primero se muestra una vista previa; nada se guarda hasta
            confirmar.
          </CardDescription>
        )}
      </CardHeader>
      {abierto && (
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="csv">Archivo</Label>
              <Input
                id="csv"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => void elegir(e.target.files?.[0])}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="sede-stock">El stock inicial entra en</Label>
              <select
                id="sede-stock"
                className="h-9 rounded-md border bg-transparent px-3 text-sm"
                value={sedeId}
                onChange={(e) => {
                  setSedeId(e.target.value)
                  setResultado(null)
                }}
              >
                <option value="">Ninguna sede (sin stock inicial)</option>
                {sedes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nombre}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          {resultado?.errorArchivo && (
            <p className="text-sm text-destructive">{resultado.errorArchivo}</p>
          )}
          {resultado && !resultado.errorArchivo && (
            <div className="flex flex-col gap-3 text-sm">
              {resultado.creados > 0 ? (
                <p className="font-medium text-green-700">
                  Se importaron {resultado.creados} productos. Las cajas los reciben en la próxima
                  sincronización.
                </p>
              ) : (
                <p>
                  <b>{archivo}</b>: {resultado.validas} productos listos para importar
                  {resultado.errores.length > 0 &&
                    `, ${resultado.errores.length} con errores (no se importan)`}
                  .
                </p>
              )}
              {resultado.creados === 0 && resultado.categoriasNuevas.length > 0 && (
                <p className="text-muted-foreground">
                  Categorías nuevas: {resultado.categoriasNuevas.join(', ')}
                </p>
              )}
              {resultado.creados === 0 && resultado.proveedoresNuevos.length > 0 && (
                <p className="text-muted-foreground">
                  Proveedores nuevos: {resultado.proveedoresNuevos.join(', ')}
                </p>
              )}
              {resultado.codigosDescartados.length > 0 && (
                <p className="text-amber-600 dark:text-amber-500">
                  Se omitieron {resultado.codigosDescartados.length} códigos no numéricos (el
                  producto se importa igual, sin ese código):{' '}
                  {resultado.codigosDescartados.join(', ')}
                </p>
              )}
              {resultado.errores.length > 0 && (
                <div className="max-h-72 overflow-y-auto rounded-md border">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50 text-left">
                      <tr>
                        <th className="p-2">Línea</th>
                        <th className="p-2">Producto</th>
                        <th className="p-2">Problema</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resultado.errores.map((e) => (
                        <tr key={e.linea} className="border-t">
                          <td className="p-2 tabular-nums">{e.linea}</td>
                          <td className="p-2">{e.nombre}</td>
                          <td className="p-2 text-destructive">{e.errores.join(' · ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {resultado.creados === 0 && resultado.validas > 0 && csv && (
                <Button
                  className="self-start"
                  disabled={enviando}
                  onClick={() => void enviar(csv, true)}
                >
                  Importar {resultado.validas} productos
                </Button>
              )}
            </div>
          )}
        </CardContent>
      )}
    </Card>
  )
}

function NuevoProducto({ onCerrar, onCreado }: { onCerrar: () => void; onCreado: () => void }) {
  const [categorias, setCategorias] = useState<{ id: string; nombre: string }[]>([])
  const [nombre, setNombre] = useState('')
  const [codigos, setCodigos] = useState('')
  const [unidadVenta, setUnidadVenta] = useState<'unidad' | 'kg'>('unidad')
  const [categoriaId, setCategoriaId] = useState('')
  const [costo, setCosto] = useState('')
  const [precio, setPrecio] = useState('')
  const [activo, setActivo] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  useEffect(() => {
    void api<{ categorias: { id: string; nombre: string }[] }>('/api/categorias')
      .then((r) => setCategorias(r.categorias))
      .catch(() => undefined)
  }, [])

  async function guardar() {
    setError(null)
    const precioC = parsePesos(precio)
    const costoC = costo.trim() ? parsePesos(costo) : 0
    if (!nombre.trim()) return setError('Falta el nombre')
    if (precioC === null) return setError('Precio inválido')
    if (costoC === null) return setError('Costo inválido')
    setEnviando(true)
    try {
      await api('/api/productos', {
        body: {
          nombre: nombre.trim(),
          codigos: codigos
            .split(/[\s,;]+/)
            .map((c) => c.trim())
            .filter(Boolean),
          unidadVenta,
          categoriaId: categoriaId || null,
          proveedorId: null,
          costo: costoC,
          margenBps: null,
          precioVenta: precioC,
          alicuotaIvaBps: 2100,
          stockMinimo: 0,
          controlaStock: true,
          activo,
          sedes: [],
        },
      })
      onCreado()
    } catch (e) {
      setError(mensajeDeError(e))
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Nuevo producto</CardTitle>
        <CardDescription>
          Alta manual. Para cargar muchos de una vez, usá la importación por CSV.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1 sm:col-span-2">
          <Label htmlFor="np-nombre">Nombre</Label>
          <Input id="np-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <Label htmlFor="np-codigos">Códigos de barra</Label>
          <Input
            id="np-codigos"
            value={codigos}
            onChange={(e) => setCodigos(e.target.value)}
            placeholder="Separados por coma o espacio (opcional)"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="np-unidad">Unidad de venta</Label>
          <select
            id="np-unidad"
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            value={unidadVenta}
            onChange={(e) => setUnidadVenta(e.target.value as 'unidad' | 'kg')}
          >
            <option value="unidad">Por unidad</option>
            <option value="kg">Por kilo</option>
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="np-categoria">Categoría</Label>
          <select
            id="np-categoria"
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            value={categoriaId}
            onChange={(e) => setCategoriaId(e.target.value)}
          >
            <option value="">Sin categoría</option>
            {categorias.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="np-costo">Costo</Label>
          <Input
            id="np-costo"
            inputMode="decimal"
            value={costo}
            onChange={(e) => setCosto(e.target.value)}
            placeholder="0,00"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="np-precio">Precio de venta</Label>
          <Input
            id="np-precio"
            inputMode="decimal"
            value={precio}
            onChange={(e) => setPrecio(e.target.value)}
            placeholder="0,00"
          />
        </div>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={activo} onChange={(e) => setActivo(e.target.checked)} />
          Activo (se vende en la caja)
        </label>
        {error && <p className="text-sm text-destructive sm:col-span-2">{error}</p>}
        <div className="flex gap-2 sm:col-span-2">
          <Button onClick={() => void guardar()} disabled={enviando}>
            Crear producto
          </Button>
          <Button variant="ghost" onClick={onCerrar}>
            Cancelar
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
