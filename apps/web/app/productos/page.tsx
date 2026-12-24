'use client'

import { formatARS, type ErrorFila } from '@kiosco/shared'
import { useCallback, useEffect, useState } from 'react'
import { ActualizarPrecios } from '@/components/panel/actualizar-precios'
import { EditarProducto } from '@/components/panel/editar-producto'
import { useMe } from '@/components/panel/encabezado'
import { Shell } from '@/components/panel/shell'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, mensajeDeError } from '@/lib/cliente'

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
      {editando && (
        <EditarProducto
          key={editando}
          id={editando}
          onCerrar={() => setEditando(null)}
          onGuardado={() => {
            setEditando(null)
            void cargar(busqueda, pendientes)
          }}
        />
      )}
      <section className="flex flex-col gap-3">
        <div className="flex items-end justify-between gap-4">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-medium">Catálogo</h2>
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
                  <th className="p-2 font-medium">Producto</th>
                  <th className="p-2 font-medium">Códigos</th>
                  <th className="p-2 font-medium">Categoría</th>
                  <th className="p-2 text-right font-medium">Precio</th>
                </tr>
              </thead>
              <tbody>
                {productos.map((p) => (
                  <tr key={p.id} className="border-t">
                    <td className="p-2">
                      {importa ? (
                        <button
                          type="button"
                          className="text-left underline-offset-2 hover:underline"
                          onClick={() => {
                            setEditando(p.id)
                            window.scrollTo({ top: 0, behavior: 'smooth' })
                          }}
                        >
                          {p.nombre}
                        </button>
                      ) : (
                        p.nombre
                      )}{' '}
                      {!p.activo && <Badge variant="outline">inactivo</Badge>}
                      {p.revisionPendiente && <Badge variant="secondary">a revisar</Badge>}
                    </td>
                    <td className="p-2 font-mono text-xs">{p.codigos.join(' · ')}</td>
                    <td className="p-2 text-muted-foreground">{p.categoria}</td>
                    <td className="p-2 text-right tabular-nums">{formatARS(p.precioVenta)}</td>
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
        <CardTitle>Importar productos (CSV)</CardTitle>
        <CardDescription>
          Columnas: <b>nombre</b>, <b>codigo</b> (varios separados por espacio), <b>precio</b> (o
          costo y margen), y opcionales categoria, proveedor, iva, unidad (unidad o kg), stock
          inicial y stock minimo. Primero se muestra una vista previa; nada se guarda hasta
          confirmar.
        </CardDescription>
      </CardHeader>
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
    </Card>
  )
}
