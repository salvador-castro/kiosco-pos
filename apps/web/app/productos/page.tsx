'use client'

import { formatARS, parsePesos, type ErrorFila } from '@kiosco/shared'
import { ChevronDown, ChevronRight, Download, Pencil, Plus } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { ActualizarPrecios } from '@/components/panel/actualizar-precios'
import { EditarProducto } from '@/components/panel/editar-producto'
import { useMe } from '@/components/panel/encabezado'
import { Shell } from '@/components/panel/shell'
import { BotonIcono, Campo, Filtro, Select, Tabla, Td, Th } from '@/components/panel/ui'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/cliente'
import { avisarError, avisarExito } from '@/lib/toast'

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
    } catch (e) {
      avisarError(e)
    }
  }, [])

  useEffect(() => {
    const t = setTimeout(() => void cargar(busqueda, pendientes, pagina), 250)
    return () => clearTimeout(t)
  }, [busqueda, pendientes, pagina, cargar])

  if (error)
    return (
      <p className="p-6 text-muted-foreground">
        No se pudo cargar la página. Actualizá e intentá de nuevo.
      </p>
    )
  if (!me) return <p className="p-6 text-muted-foreground">Cargando…</p>
  const importa = me.permisos.includes('productos.precio_general')
  const masiva = me.permisos.includes('precios.actualizacion_masiva')
  const activos = [busqueda.trim() !== '', pendientes].filter(Boolean).length

  return (
    <Shell
      me={me}
      titulo="Productos"
      accion={
        importa ? (
          <Button onClick={() => setCreando((v) => !v)}>
            <Plus /> Nuevo producto
          </Button>
        ) : undefined
      }
    >
      {importa && <Importar alTerminar={() => void cargar(busqueda, pendientes)} />}
      {masiva && <ActualizarPrecios alTerminar={() => void cargar(busqueda, pendientes)} />}
      {importa && creando && (
        <Dialog open onOpenChange={(o) => !o && setCreando(false)}>
          <DialogContent className="max-w-3xl">
            <DialogTitle className="text-title font-semibold">Nuevo producto</DialogTitle>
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

      <Filtro activos={activos}>
        <Campo label="Buscar" htmlFor="f-prod">
          <Input
            id="f-prod"
            placeholder="Nombre o código"
            value={busqueda}
            onChange={(e) => {
              setPagina(0)
              setBusqueda(e.target.value)
            }}
          />
        </Campo>
        <Campo label="Estado" htmlFor="f-estado">
          <Select
            id="f-estado"
            value={pendientes ? 'pendientes' : 'todos'}
            onChange={(e) => {
              setPagina(0)
              setPendientes(e.target.value === 'pendientes')
            }}
          >
            <option value="todos">Todos</option>
            <option value="pendientes">Pendientes de revisión</option>
          </Select>
        </Campo>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setPagina(0)
            setBusqueda('')
            setPendientes(false)
          }}
        >
          Limpiar
        </Button>
        <Button type="button" variant="outline" onClick={() => void exportar().catch(avisarError)}>
          <Download /> Exportar a Excel (CSV)
        </Button>
      </Filtro>

      {productos && productos.length === 0 && (
        <p className="text-muted-foreground">
          {busqueda ? 'No hay productos con esa búsqueda.' : 'Todavía no hay productos.'}
        </p>
      )}
      {productos && productos.length > 0 && (
        <Tabla>
          <thead>
            <tr>
              <Th className="hidden sm:table-cell">Código</Th>
              <Th>Producto</Th>
              <Th className="text-right">Precio</Th>
              {importa && <Th className="text-right">Acción</Th>}
            </tr>
          </thead>
          <tbody>
            {productos.map((p) => (
              <tr key={p.id} className={p.activo ? '' : 'text-muted-foreground'}>
                <Td className="hidden font-mono text-note sm:table-cell">
                  {p.codigos.join(' · ')}
                </Td>
                <Td className="font-medium">
                  {p.nombre}
                  {!p.activo && (
                    <span className="ml-2 text-note font-normal text-muted-foreground">
                      Inactivo
                    </span>
                  )}
                  {p.revisionPendiente && (
                    <span className="ml-2 text-note font-normal text-muted-foreground">
                      A revisar
                    </span>
                  )}
                </Td>
                <Td className="text-right tabular-nums">{formatARS(p.precioVenta)}</Td>
                {importa && (
                  <Td>
                    <div className="flex justify-end">
                      <BotonIcono
                        etiqueta={`Editar ${p.nombre}`}
                        onClick={() => {
                          setEditando(p.id)
                          window.scrollTo({ top: 0, behavior: 'smooth' })
                        }}
                      >
                        <Pencil className="size-5" />
                      </BotonIcono>
                    </div>
                  </Td>
                )}
              </tr>
            ))}
          </tbody>
        </Tabla>
      )}
      {total > 0 && (
        <div className="flex items-center justify-between gap-4 text-muted-foreground">
          <span>
            {pagina * porPagina + 1}–{Math.min(total, (pagina + 1) * porPagina)} de {total}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={pagina === 0}
              onClick={() => setPagina((p) => Math.max(0, p - 1))}
            >
              Anterior
            </Button>
            <Button
              variant="outline"
              disabled={(pagina + 1) * porPagina >= total}
              onClick={() => setPagina((p) => p + 1)}
            >
              Siguiente
            </Button>
          </div>
        </div>
      )}
    </Shell>
  )
}

function Importar({ alTerminar }: { alTerminar: () => void }) {
  const [csv, setCsv] = useState<string | null>(null)
  const [archivo, setArchivo] = useState('')
  const [sedes, setSedes] = useState<{ id: string; nombre: string }[]>([])
  const [sedeId, setSedeId] = useState('')
  const [resultado, setResultado] = useState<Resultado | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [abierto, setAbierto] = useState(false)

  useEffect(() => {
    api<{ sedes: { id: string; nombre: string }[] }>('/api/sedes')
      .then((r) => setSedes(r.sedes))
      .catch(() => {})
  }, [])

  async function enviar(texto: string, confirmar: boolean) {
    setEnviando(true)
    try {
      const r = await api<Resultado>('/api/productos/importar', {
        body: { csv: texto, sedeId: sedeId || null, confirmar },
      })
      setResultado(r)
      if (confirmar && r.creados) {
        alTerminar()
        avisarExito(
          `${r.creados} producto${r.creados === 1 ? '' : 's'} importado${r.creados === 1 ? '' : 's'}.`,
        )
      }
    } catch (e) {
      avisarError(e)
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
    <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          className="flex items-center gap-2 text-left"
          onClick={() => setAbierto((v) => !v)}
          aria-expanded={abierto}
        >
          {abierto ? <ChevronDown className="size-5" /> : <ChevronRight className="size-5" />}
          <span className="font-semibold">Importar productos (CSV)</span>
        </button>
        <Button type="button" variant="outline" onClick={descargarModelo}>
          <Download /> Descargar modelo
        </Button>
      </div>
      {abierto && (
        <p className="text-note text-muted-foreground">
          Columnas: <b>nombre</b>, <b>codigo</b> (varios separados por espacio), <b>precio</b> (o
          costo y margen), y opcionales categoria, proveedor, iva, unidad (unidad o kg), stock
          inicial y stock minimo. Primero se muestra una vista previa; nada se guarda hasta
          confirmar.
        </p>
      )}
      {abierto && (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo label="Archivo" htmlFor="csv">
              <Input
                id="csv"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => void elegir(e.target.files?.[0])}
              />
            </Campo>
            <Campo label="El stock inicial entra en" htmlFor="sede-stock">
              <Select
                id="sede-stock"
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
              </Select>
            </Campo>
          </div>
          {resultado?.errorArchivo && <p className="text-destructive">{resultado.errorArchivo}</p>}
          {resultado && !resultado.errorArchivo && (
            <div className="flex flex-col gap-3">
              {resultado.creados > 0 ? (
                <p className="font-medium">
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
                <p className="text-muted-foreground">
                  Se omitieron {resultado.codigosDescartados.length} códigos no numéricos (el
                  producto se importa igual, sin ese código):{' '}
                  {resultado.codigosDescartados.join(', ')}
                </p>
              )}
              {resultado.errores.length > 0 && (
                <div className="max-h-72 overflow-y-auto rounded-md border">
                  <table className="w-full border-collapse text-left">
                    <thead>
                      <tr>
                        <Th>Línea</Th>
                        <Th>Producto</Th>
                        <Th>Problema</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {resultado.errores.map((e) => (
                        <tr key={e.linea}>
                          <Td className="tabular-nums">{e.linea}</Td>
                          <Td>{e.nombre}</Td>
                          <Td className="text-destructive">{e.errores.join(' · ')}</Td>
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
        </div>
      )}
    </section>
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
  const [enviando, setEnviando] = useState(false)

  useEffect(() => {
    void api<{ categorias: { id: string; nombre: string }[] }>('/api/categorias')
      .then((r) => setCategorias(r.categorias))
      .catch(() => undefined)
  }, [])

  async function guardar() {
    const precioC = parsePesos(precio)
    const costoC = costo.trim() ? parsePesos(costo) : 0
    if (!nombre.trim()) return avisarError('Falta el nombre')
    if (precioC === null) return avisarError('Precio inválido')
    if (costoC === null) return avisarError('Costo inválido')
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
      avisarExito(`“${nombre.trim()}” creado.`)
      onCreado()
    } catch (e) {
      avisarError(e)
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground">
        Alta manual. Para cargar muchos de una vez, usá la importación por CSV.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo label="Nombre" htmlFor="np-nombre" className="sm:col-span-2">
          <Input id="np-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} />
        </Campo>
        <Campo label="Códigos de barra" htmlFor="np-codigos" className="sm:col-span-2">
          <Input
            id="np-codigos"
            value={codigos}
            onChange={(e) => setCodigos(e.target.value)}
            placeholder="Separados por coma o espacio (opcional)"
          />
        </Campo>
        <Campo label="Unidad de venta" htmlFor="np-unidad">
          <Select
            id="np-unidad"
            value={unidadVenta}
            onChange={(e) => setUnidadVenta(e.target.value as 'unidad' | 'kg')}
          >
            <option value="unidad">Por unidad</option>
            <option value="kg">Por kilo</option>
          </Select>
        </Campo>
        <Campo label="Categoría" htmlFor="np-categoria">
          <Combobox
            id="np-categoria"
            value={categoriaId}
            onChange={setCategoriaId}
            options={categorias.map((c) => ({ value: c.id, label: c.nombre }))}
            vacioLabel="Sin categoría"
            placeholder="Elegí una categoría"
          />
        </Campo>
        <Campo label="Costo" htmlFor="np-costo">
          <Input
            id="np-costo"
            inputMode="decimal"
            value={costo}
            onChange={(e) => setCosto(e.target.value)}
            placeholder="0,00"
          />
        </Campo>
        <Campo label="Precio de venta" htmlFor="np-precio">
          <Input
            id="np-precio"
            inputMode="decimal"
            value={precio}
            onChange={(e) => setPrecio(e.target.value)}
            placeholder="0,00"
          />
        </Campo>
        <label className="flex items-center gap-2 sm:col-span-2">
          <input
            type="checkbox"
            className="size-4"
            checked={activo}
            onChange={(e) => setActivo(e.target.checked)}
          />
          Activo (se vende en la caja)
        </label>
      </div>
      <div className="flex gap-2">
        <Button onClick={() => void guardar()} disabled={enviando}>
          Crear producto
        </Button>
        <Button variant="ghost" onClick={onCerrar}>
          Cancelar
        </Button>
      </div>
    </div>
  )
}
