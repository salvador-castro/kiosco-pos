/**
 * Catalog from the panel: list and CSV import. Rows are written straight to Postgres and
 * reach the cajas in their next pull (marcar_cambio). Every query is scoped by the
 * session's comercio.
 */
import {
  leerCsvProductos,
  MOTIVO_STOCK_INICIAL,
  newId,
  type ErrorFila,
  type FilaImportada,
  type ProductoExportado,
} from '@kiosco/shared'
import { and, asc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm'
import { ApiError } from '../auth'
import {
  categorias,
  eventosPanel,
  historialPrecios,
  movimientosStock,
  productoCodigos,
  productos,
  proveedores,
  sedes,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import type { Actor } from './sedes'

export interface ProductoPanel {
  id: string
  nombre: string
  codigos: string[]
  categoria: string | null
  precioVenta: number
  costo: number
  unidadVenta: 'unidad' | 'kg'
  activo: boolean
  /** Created by an encargado, waiting for a dueño/admin to review it. */
  revisionPendiente: boolean
}

/** Default page size for the panel product list. */
export const PRODUCTOS_POR_PAGINA = 10

/** The shared filter of the panel product list (name or code prefix, pending review). */
function condicionesProductos(
  db: DbLike,
  comercioId: string,
  busqueda: string,
  pendientes: boolean,
) {
  const b = busqueda.trim().replace(/[\\%_]/g, (c) => `\\${c}`)
  const conCodigo = db
    .select({ id: productoCodigos.productoId })
    .from(productoCodigos)
    .where(
      and(
        eq(productoCodigos.comercioId, comercioId),
        isNull(productoCodigos.deletedAt),
        ilike(productoCodigos.codigo, `${b}%`),
      ),
    )
  return and(
    eq(productos.comercioId, comercioId),
    isNull(productos.deletedAt),
    b ? or(ilike(productos.nombre, `%${b}%`), inArray(productos.id, conCodigo)) : undefined,
    pendientes ? eq(productos.revisionPendiente, true) : undefined,
  )
}

/** How many products match the filter (for pagination). */
export async function contarProductosPanel(
  db: DbLike,
  comercioId: string,
  busqueda = '',
  { pendientes = false } = {},
): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int`.mapWith(Number) })
    .from(productos)
    .where(condicionesProductos(db, comercioId, busqueda, pendientes))
  return r?.n ?? 0
}

/**
 * One page of live products, by name; `busqueda` matches the name or a code prefix and
 * `pendientes` keeps only the ones waiting for review.
 */
export async function listarProductosPanel(
  db: DbLike,
  comercioId: string,
  busqueda = '',
  { pendientes = false, pagina = 0, porPagina = 200 } = {},
): Promise<ProductoPanel[]> {
  const filas = await db
    .select({
      id: productos.id,
      nombre: productos.nombre,
      categoria: categorias.nombre,
      precioVenta: productos.precioVenta,
      costo: productos.costo,
      unidadVenta: productos.unidadVenta,
      activo: productos.activo,
      revisionPendiente: productos.revisionPendiente,
    })
    .from(productos)
    .leftJoin(
      categorias,
      and(eq(categorias.comercioId, comercioId), eq(categorias.id, productos.categoriaId)),
    )
    .where(condicionesProductos(db, comercioId, busqueda, pendientes))
    .orderBy(asc(productos.nombre))
    .limit(porPagina)
    .offset(Math.max(0, pagina) * porPagina)
  const codigos = filas.length
    ? await db
        .select({ productoId: productoCodigos.productoId, codigo: productoCodigos.codigo })
        .from(productoCodigos)
        .where(
          and(
            eq(productoCodigos.comercioId, comercioId),
            isNull(productoCodigos.deletedAt),
            inArray(
              productoCodigos.productoId,
              filas.map((f) => f.id),
            ),
          ),
        )
    : []
  return filas.map((f) => ({
    ...f,
    codigos: codigos.filter((c) => c.productoId === f.id).map((c) => c.codigo),
  }))
}

export interface ResultadoImportacion {
  /** Rows that are (or, in a preview, would be) created. */
  validas: number
  errores: ErrorFila[]
  errorArchivo: string | null
  categoriasNuevas: string[]
  proveedoresNuevos: string[]
  /** Non-numeric codes dropped so the product imports anyway (e.g. "C1"). */
  codigosDescartados: string[]
  /** Only when confirmed. */
  creados: number
}

const clave = (s: string) => s.trim().toLowerCase()

/** Inserts in slices: a 5000-row import would go past Postgres' parameter limit. */
async function insertarEnTandas<T>(filas: T[], insertar: (tanda: T[]) => Promise<unknown>) {
  for (let i = 0; i < filas.length; i += 500) await insertar(filas.slice(i, i + 500))
}

/**
 * Checks a product CSV against the comercio (codes and names already used) and, with
 * `confirmar`, creates the valid rows in one transaction: products, codes, missing
 * categories and suppliers, price history and, with `sedeId`, the initial stock there.
 * Rows with errors are skipped and returned.
 */
export async function importarProductos(
  db: DbLike,
  actor: Actor,
  d: { csv: string; sedeId: string | null; confirmar: boolean },
  ahora = new Date(),
): Promise<ResultadoImportacion> {
  const lectura = leerCsvProductos(d.csv)
  const vacio = {
    validas: 0,
    categoriasNuevas: [],
    proveedoresNuevos: [],
    codigosDescartados: lectura.codigosDescartados,
    creados: 0,
  }
  if (lectura.errorArchivo) return { ...vacio, errores: [], errorArchivo: lectura.errorArchivo }

  if (d.sedeId) {
    const [sede] = await db
      .select({ id: sedes.id })
      .from(sedes)
      .where(
        and(
          eq(sedes.id, d.sedeId),
          eq(sedes.comercioId, actor.comercioId),
          isNull(sedes.deletedAt),
        ),
      )
    if (!sede) throw new ApiError(404, 'sede_inexistente', 'La sede no existe')
  }

  // Codes and names already in the comercio.
  const todos = lectura.filas.flatMap((f) => f.codigos)
  const usados = new Map<string, string>()
  for (let i = 0; i < todos.length; i += 1000) {
    const filas = await db
      .select({ codigo: productoCodigos.codigo, nombre: productos.nombre })
      .from(productoCodigos)
      .innerJoin(
        productos,
        and(
          eq(productos.comercioId, actor.comercioId),
          eq(productos.id, productoCodigos.productoId),
        ),
      )
      .where(
        and(
          eq(productoCodigos.comercioId, actor.comercioId),
          isNull(productoCodigos.deletedAt),
          inArray(productoCodigos.codigo, todos.slice(i, i + 1000)),
        ),
      )
    for (const f of filas) usados.set(f.codigo, f.nombre)
  }
  const nombres = new Set(
    (
      await db
        .select({ n: sql<string>`lower(${productos.nombre})` })
        .from(productos)
        .where(and(eq(productos.comercioId, actor.comercioId), isNull(productos.deletedAt)))
    ).map((r) => r.n),
  )

  const errores = [...lectura.errores]
  const validas: FilaImportada[] = []
  for (const f of lectura.filas) {
    const errs = [
      ...(nombres.has(clave(f.nombre)) ? ['Ya existe un producto con ese nombre'] : []),
      ...f.codigos
        .filter((c) => usados.has(c))
        .map((c) => `El código ${c} ya es de "${usados.get(c)}"`),
    ]
    if (errs.length) errores.push({ linea: f.linea, nombre: f.nombre, errores: errs })
    else {
      validas.push(f)
      nombres.add(clave(f.nombre))
    }
  }
  errores.sort((a, b) => a.linea - b.linea)

  const existentes = async (t: typeof categorias | typeof proveedores) =>
    new Map(
      (
        await db
          .select({ id: t.id, nombre: t.nombre })
          .from(t)
          .where(and(eq(t.comercioId, actor.comercioId), isNull(t.deletedAt)))
      ).map((r) => [clave(r.nombre), r.id]),
    )
  const cats = await existentes(categorias)
  const provs = await existentes(proveedores)
  const nuevos = (valores: (string | null)[], ya: Map<string, string>) => [
    ...new Map(
      valores.filter((v): v is string => !!v && !ya.has(clave(v))).map((v) => [clave(v), v]),
    ).values(),
  ]
  const categoriasNuevas = nuevos(
    validas.map((f) => f.categoria),
    cats,
  )
  const proveedoresNuevos = nuevos(
    validas.map((f) => f.proveedor),
    provs,
  )
  const resultado = {
    validas: validas.length,
    errores,
    errorArchivo: null,
    categoriasNuevas,
    proveedoresNuevos,
    codigosDescartados: lectura.codigosDescartados,
    creados: 0,
  }
  if (!d.confirmar || !validas.length) return resultado

  await db.transaction(async (tx) => {
    const base = { comercioId: actor.comercioId, createdAt: ahora, updatedAt: ahora }
    for (const nombre of categoriasNuevas) {
      const id = newId()
      await tx.insert(categorias).values({ ...base, id, nombre })
      cats.set(clave(nombre), id)
    }
    for (const nombre of proveedoresNuevos) {
      const id = newId()
      await tx.insert(proveedores).values({ ...base, id, nombre })
      provs.set(clave(nombre), id)
    }
    const filas = validas.map((f) => ({ f, id: newId() }))
    const loteId = newId()
    await insertarEnTandas(filas, (t) =>
      tx.insert(productos).values(
        t.map(({ f, id }) => ({
          ...base,
          id,
          nombre: f.nombre,
          categoriaId: f.categoria ? cats.get(clave(f.categoria))! : null,
          proveedorId: f.proveedor ? provs.get(clave(f.proveedor))! : null,
          unidadVenta: f.unidadVenta,
          costo: f.costo,
          margenBps: f.margenBps,
          precioVenta: f.precioVenta,
          alicuotaIvaBps: f.alicuotaIvaBps,
          stockMinimo: f.stockMinimo,
          creadoPor: actor.perfilId,
        })),
      ),
    )
    const codigos = filas.flatMap(({ f, id }) =>
      f.codigos.map((codigo) => ({ ...base, id: newId(), productoId: id, codigo })),
    )
    await insertarEnTandas(codigos, (t) => tx.insert(productoCodigos).values(t))
    await insertarEnTandas(filas, (t) =>
      tx.insert(historialPrecios).values(
        t.map(({ f, id }) => ({
          id: newId(),
          comercioId: actor.comercioId,
          productoId: id,
          precioNuevo: f.precioVenta,
          costoNuevo: f.costo,
          perfilId: actor.perfilId,
          motivo: 'importación',
          loteId,
          createdAt: ahora,
        })),
      ),
    )
    if (d.sedeId) {
      const sedeId = d.sedeId
      const conStock = filas.filter(({ f }) => f.stockInicial)
      await insertarEnTandas(conStock, (t) =>
        tx.insert(movimientosStock).values(
          t.map(({ f, id }) => ({
            id: newId(),
            comercioId: actor.comercioId,
            productoId: id,
            sedeId,
            tipo: 'ajuste' as const,
            cantidad: f.stockInicial!,
            costoUnitario: f.costo,
            motivo: MOTIVO_STOCK_INICIAL,
            perfilId: actor.perfilId,
            createdAt: ahora,
          })),
        ),
      )
    }
    await tx.insert(eventosPanel).values({
      tipo: 'productos_importados',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { cantidad: filas.length, loteId, sedeId: d.sedeId },
    })
  })
  return { ...resultado, creados: validas.length }
}

/** Suppliers of the comercio, by name (panel pickers). */
export async function listarProveedores(db: DbLike, comercioId: string) {
  return db
    .select({ id: proveedores.id, nombre: proveedores.nombre })
    .from(proveedores)
    .where(and(eq(proveedores.comercioId, comercioId), isNull(proveedores.deletedAt)))
    .orderBy(asc(proveedores.nombre))
}

/** The whole live catalog, in the export's shape (CSV with the import's columns). */
export async function exportarProductos(
  db: DbLike,
  comercioId: string,
): Promise<ProductoExportado[]> {
  const filas = await db
    .select({
      id: productos.id,
      nombre: productos.nombre,
      categoria: categorias.nombre,
      proveedor: proveedores.nombre,
      unidadVenta: productos.unidadVenta,
      costo: productos.costo,
      margenBps: productos.margenBps,
      precioVenta: productos.precioVenta,
      alicuotaIvaBps: productos.alicuotaIvaBps,
      stockMinimo: productos.stockMinimo,
      activo: productos.activo,
    })
    .from(productos)
    .leftJoin(
      categorias,
      and(eq(categorias.comercioId, comercioId), eq(categorias.id, productos.categoriaId)),
    )
    .leftJoin(
      proveedores,
      and(eq(proveedores.comercioId, comercioId), eq(proveedores.id, productos.proveedorId)),
    )
    .where(and(eq(productos.comercioId, comercioId), isNull(productos.deletedAt)))
    .orderBy(asc(productos.nombre))
  const codigos = await db
    .select({ productoId: productoCodigos.productoId, codigo: productoCodigos.codigo })
    .from(productoCodigos)
    .where(and(eq(productoCodigos.comercioId, comercioId), isNull(productoCodigos.deletedAt)))
    .orderBy(asc(productoCodigos.codigo))
  const porProducto = new Map<string, string[]>()
  for (const c of codigos)
    porProducto.set(c.productoId, [...(porProducto.get(c.productoId) ?? []), c.codigo])
  return filas.map(({ id, ...f }) => ({ ...f, codigos: porProducto.get(id) ?? [] }))
}
