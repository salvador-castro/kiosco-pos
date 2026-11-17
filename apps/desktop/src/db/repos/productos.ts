import {
  MOTIVO_STOCK_INICIAL,
  newId,
  productoSchema,
  type ProductoDatos,
  type ProductoInput,
} from '@kiosco/shared'
import { and, asc, count, eq, exists, inArray, isNull, like, or, sql, type SQL } from 'drizzle-orm'
import type { Db } from '../proxy'
import {
  categorias,
  historialPrecios,
  movimientosStock,
  productoCodigos,
  productos,
  proveedores,
  stockActual,
} from '../schema'
import { ErrorNegocio, exigirPermiso, insertOutbox, iso, metaAlta, type Actor } from './comun'

type Producto = typeof productos.$inferSelect

export interface ProductoFila {
  id: string
  nombre: string
  unidadVenta: Producto['unidadVenta']
  costo: number
  margenBps: number | null
  precioVenta: number
  activo: boolean
  controlaStock: boolean
  stockMinimo: number
  categoria: string | null
  proveedor: string | null
  /** Live barcodes, comma separated. */
  codigos: string
  /** Thousandths (sum of stock movements). */
  stock: number
}

export interface FiltroProductos {
  busqueda?: string
  categoriaId?: string | null
  proveedorId?: string | null
  estado?: 'activos' | 'inactivos' | 'todos'
  limite?: number
  desde?: number
}

const codigosVivos = and(
  eq(productoCodigos.productoId, productos.id),
  isNull(productoCodigos.deletedAt),
)

/** Escapes LIKE wildcards in user input (we use `\` as the escape char). */
const escaparLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)

/**
 * Paginated product list. `busqueda` matches name words (all of them, any order) or a
 * barcode prefix.
 */
export async function listarProductos(
  db: Db,
  {
    busqueda = '',
    categoriaId,
    proveedorId,
    estado = 'activos',
    limite = 50,
    desde = 0,
  }: FiltroProductos = {},
): Promise<{ filas: ProductoFila[]; total: number }> {
  const condiciones: (SQL | undefined)[] = [isNull(productos.deletedAt)]
  if (estado !== 'todos') condiciones.push(eq(productos.activo, estado === 'activos'))
  if (categoriaId) condiciones.push(eq(productos.categoriaId, categoriaId))
  if (proveedorId) condiciones.push(eq(productos.proveedorId, proveedorId))

  const q = busqueda.trim()
  if (q) {
    const palabras = q
      .split(/\s+/)
      .map((p) => sql`${productos.nombre} like ${`%${escaparLike(p)}%`} escape '\\'`)
    condiciones.push(
      or(
        and(...palabras),
        /^\d+$/.test(q)
          ? exists(
              db
                .select({ x: sql`1` })
                .from(productoCodigos)
                .where(and(codigosVivos, like(productoCodigos.codigo, `${q}%`))),
            )
          : undefined,
      ),
    )
  }
  const where = and(...condiciones)

  const [filas, totalFila] = await Promise.all([
    db
      .select({
        id: productos.id,
        nombre: productos.nombre,
        unidadVenta: productos.unidadVenta,
        costo: productos.costo,
        margenBps: productos.margenBps,
        precioVenta: productos.precioVenta,
        activo: productos.activo,
        controlaStock: productos.controlaStock,
        stockMinimo: productos.stockMinimo,
        categoria: categorias.nombre,
        proveedor: proveedores.nombre,
        codigos: sql<string>`coalesce((select group_concat(${productoCodigos.codigo}, ', ') from ${productoCodigos} where ${codigosVivos}), '')`,
        stock: sql<number>`coalesce(${stockActual.stock}, 0)`,
      })
      .from(productos)
      .leftJoin(categorias, eq(categorias.id, productos.categoriaId))
      .leftJoin(proveedores, eq(proveedores.id, productos.proveedorId))
      .leftJoin(stockActual, eq(stockActual.productoId, productos.id))
      .where(where)
      .orderBy(asc(sql`lower(${productos.nombre})`))
      .limit(limite)
      .offset(desde),
    db.select({ n: count() }).from(productos).where(where).get(),
  ])
  return { filas, total: totalFila?.n ?? 0 }
}

/** Product id for an exact live barcode (scanner), or null. */
export async function buscarPorCodigo(db: Db, codigo: string): Promise<string | null> {
  const fila = await db
    .select({ productoId: productoCodigos.productoId })
    .from(productoCodigos)
    .innerJoin(productos, eq(productos.id, productoCodigos.productoId))
    .where(
      and(
        eq(productoCodigos.codigo, codigo.trim()),
        isNull(productoCodigos.deletedAt),
        isNull(productos.deletedAt),
      ),
    )
    .get()
  return fila?.productoId ?? null
}

export type ProductoDetalle = Producto & { codigos: string[]; stock: number }

export async function obtenerProducto(db: Db, id: string): Promise<ProductoDetalle | null> {
  const p = await db
    .select()
    .from(productos)
    .where(and(eq(productos.id, id), isNull(productos.deletedAt)))
    .get()
  if (!p) return null
  const [codigos, stock] = await Promise.all([
    db
      .select({ codigo: productoCodigos.codigo })
      .from(productoCodigos)
      .where(and(eq(productoCodigos.productoId, id), isNull(productoCodigos.deletedAt)))
      .orderBy(asc(productoCodigos.createdAt)),
    db
      .select({ stock: stockActual.stock })
      .from(stockActual)
      .where(eq(stockActual.productoId, id))
      .get(),
  ])
  return { ...p, codigos: codigos.map((c) => c.codigo), stock: stock?.stock ?? 0 }
}

/** Every barcode must be free (or already belong to `productoId`). */
async function verificarCodigos(db: Db, codigos: string[], productoId?: string) {
  if (codigos.length === 0) return
  const usados = await db
    .select({ codigo: productoCodigos.codigo, productoId: productos.id, nombre: productos.nombre })
    .from(productoCodigos)
    .innerJoin(productos, eq(productos.id, productoCodigos.productoId))
    .where(and(inArray(productoCodigos.codigo, codigos), isNull(productoCodigos.deletedAt)))
  const ajeno = usados.find((u) => u.productoId !== productoId)
  if (ajeno) throw new ErrorNegocio(`El código ${ajeno.codigo} ya lo usa "${ajeno.nombre}"`)
}

async function verificarReferencias(db: Db, datos: ProductoDatos) {
  if (datos.categoriaId) {
    const c = await db
      .select({ id: categorias.id })
      .from(categorias)
      .where(and(eq(categorias.id, datos.categoriaId), isNull(categorias.deletedAt)))
      .get()
    if (!c) throw new ErrorNegocio('La categoría elegida ya no existe')
  }
  if (datos.proveedorId) {
    const p = await db
      .select({ id: proveedores.id })
      .from(proveedores)
      .where(and(eq(proveedores.id, datos.proveedorId), isNull(proveedores.deletedAt)))
      .get()
    if (!p) throw new ErrorNegocio('El proveedor elegido ya no existe')
  }
}

const camposProducto = (d: ProductoDatos) => ({
  nombre: d.nombre,
  categoriaId: d.categoriaId,
  proveedorId: d.proveedorId,
  unidadVenta: d.unidadVenta,
  costo: d.costo,
  margenBps: d.margenBps,
  precioVenta: d.precioVenta,
  alicuotaIvaBps: d.alicuotaIvaBps,
  stockMinimo: d.stockMinimo,
  controlaStock: d.controlaStock,
  activo: d.activo,
})

function insertCodigo(db: Db, productoId: string, codigo: string, now: Date) {
  const fila = { id: newId(), productoId, codigo, ...metaAlta(now) }
  return [
    db.insert(productoCodigos).values(fila),
    insertOutbox(db, 'producto_codigos', fila.id, productoCodigos, fila, now),
  ] as const
}

function insertHistorial(
  db: Db,
  actor: Actor,
  productoId: string,
  anterior: { precio: number; costo: number } | null,
  nuevo: { precio: number; costo: number },
  motivo: string,
  now: Date,
) {
  const fila = {
    id: newId(),
    productoId,
    precioAnterior: anterior?.precio ?? null,
    precioNuevo: nuevo.precio,
    costoAnterior: anterior?.costo ?? null,
    costoNuevo: nuevo.costo,
    perfilId: actor.perfilId,
    motivo,
    loteId: null,
    createdAt: iso(now),
  } satisfies typeof historialPrecios.$inferInsert
  return [
    db.insert(historialPrecios).values(fila),
    insertOutbox(db, 'historial_precios', fila.id, historialPrecios, fila, now),
  ] as const
}

/**
 * New product + barcodes + price history (+ optional initial stock as an `ajuste`
 * movement with motivo "stock inicial"), all with their outbox rows in one batch.
 */
export async function crearProducto(db: Db, actor: Actor, input: ProductoInput, now = new Date()) {
  await exigirPermiso(db, actor, 'catalogo.abm')
  const datos = productoSchema.parse(input)
  await verificarCodigos(db, datos.codigos)
  await verificarReferencias(db, datos)

  const p = {
    id: newId(),
    ...camposProducto(datos),
    ...metaAlta(now),
  } satisfies typeof productos.$inferInsert
  const movimiento =
    datos.stockInicial && datos.stockInicial > 0
      ? ({
          id: newId(),
          productoId: p.id,
          tipo: 'ajuste',
          cantidad: datos.stockInicial,
          costoUnitario: p.costo,
          motivo: MOTIVO_STOCK_INICIAL,
          ventaId: null,
          compraId: null,
          perfilId: actor.perfilId,
          terminalId: actor.terminalId,
          createdAt: iso(now),
        } satisfies typeof movimientosStock.$inferInsert)
      : null

  await db.batch([
    db.insert(productos).values(p),
    insertOutbox(db, 'productos', p.id, productos, p, now),
    ...datos.codigos.flatMap((c) => insertCodigo(db, p.id, c, now)),
    ...insertHistorial(
      db,
      actor,
      p.id,
      null,
      { precio: p.precioVenta, costo: p.costo },
      'alta',
      now,
    ),
    ...(movimiento
      ? [
          db.insert(movimientosStock).values(movimiento),
          insertOutbox(db, 'movimientos_stock', movimiento.id, movimientosStock, movimiento, now),
        ]
      : []),
  ])
  return p.id
}

/**
 * Edits a product. Removed barcodes are soft-deleted, new ones inserted; a price or cost
 * change adds a `historial_precios` row. `stockInicial` is ignored (stock moves through
 * movements: bloque 6).
 */
export async function actualizarProducto(
  db: Db,
  actor: Actor,
  id: string,
  input: ProductoInput,
  now = new Date(),
) {
  await exigirPermiso(db, actor, 'catalogo.abm')
  const datos = productoSchema.parse(input)
  const anterior = await obtenerProducto(db, id)
  if (!anterior) throw new ErrorNegocio('El producto no existe')
  await verificarCodigos(db, datos.codigos, id)
  await verificarReferencias(db, datos)

  const filaAnterior = await db.select().from(productos).where(eq(productos.id, id)).get()
  if (!filaAnterior) throw new ErrorNegocio('El producto no existe')
  const fila = {
    ...filaAnterior,
    ...camposProducto(datos),
    updatedAt: iso(now),
    version: anterior.version + 1,
  }
  const quitados = anterior.codigos.filter((c) => !datos.codigos.includes(c))
  const agregados = datos.codigos.filter((c) => !anterior.codigos.includes(c))
  const filasQuitadas = quitados.length
    ? await db
        .select()
        .from(productoCodigos)
        .where(
          and(
            eq(productoCodigos.productoId, id),
            inArray(productoCodigos.codigo, quitados),
            isNull(productoCodigos.deletedAt),
          ),
        )
    : []
  const cambioPrecio = fila.precioVenta !== anterior.precioVenta || fila.costo !== anterior.costo

  await db.batch([
    db.update(productos).set(fila).where(eq(productos.id, id)),
    insertOutbox(db, 'productos', id, productos, fila, now),
    ...filasQuitadas.flatMap((c) => {
      const borrado = { ...c, deletedAt: iso(now), updatedAt: iso(now), version: c.version + 1 }
      return [
        db.update(productoCodigos).set(borrado).where(eq(productoCodigos.id, c.id)),
        insertOutbox(db, 'producto_codigos', c.id, productoCodigos, borrado, now),
      ]
    }),
    ...agregados.flatMap((c) => insertCodigo(db, id, c, now)),
    ...(cambioPrecio
      ? insertHistorial(
          db,
          actor,
          id,
          { precio: anterior.precioVenta, costo: anterior.costo },
          { precio: fila.precioVenta, costo: fila.costo },
          'edición',
          now,
        )
      : []),
  ])
}

/** Quick activate/deactivate from the list (products are never hard-deleted). */
export async function setProductoActivo(
  db: Db,
  actor: Actor,
  id: string,
  activo: boolean,
  now = new Date(),
) {
  await exigirPermiso(db, actor, 'catalogo.abm')
  const p = await db
    .select()
    .from(productos)
    .where(and(eq(productos.id, id), isNull(productos.deletedAt)))
    .get()
  if (!p) throw new ErrorNegocio('El producto no existe')
  if (p.activo === activo) return
  const fila = { ...p, activo, updatedAt: iso(now), version: p.version + 1 }
  await db.batch([
    db.update(productos).set(fila).where(eq(productos.id, id)),
    insertOutbox(db, 'productos', id, productos, fila, now),
  ])
}
