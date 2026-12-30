import {
  can,
  margenDesdePrecio,
  MOTIVO_STOCK_INICIAL,
  newId,
  productoSchema,
  type ProductoDatos,
  type ProductoInput,
} from '@kiosco/shared'
import {
  and,
  asc,
  count,
  eq,
  exists,
  inArray,
  isNull,
  like,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import type { Db } from '../proxy'
import {
  categorias,
  historialPrecios,
  movimientosStock,
  perfiles,
  productoCodigos,
  productos,
  productoSede,
  proveedores,
  sedes,
  stockActual,
} from '../schema'
import {
  enSerie,
  ErrorNegocio,
  exigirPermiso,
  insertEvento,
  insertOutbox,
  iso,
  metaAlta,
  type Actor,
} from './comun'

type Producto = typeof productos.$inferSelect
type ValoresSede = typeof productoSede.$inferSelect

/**
 * Catalog rules (PROJECT_SPEC §4/§6.2):
 *  - Products are comercio-wide; per-sede values live in `producto_sede` (no row = enabled
 *    with the general values).
 *  - Descriptive data (name, codes, category, supplier, unit): `catalogo.abm`.
 *  - General values (price, cost, margin, IVA, min stock, stock control, global active):
 *    `productos.precio_general` (dueño/admin). Cost is unique per comercio.
 *  - Per-sede values: `productos.valores_sede`, scoped to the actor's sedes.
 *  - A product created by an encargado is enabled only in their sede and stays pending
 *    review until a dueño/admin reviews it.
 */

export interface ProductoFila {
  id: string
  nombre: string
  unidadVenta: Producto['unidadVenta']
  costo: number
  margenBps: number | null
  /** Effective price in the sede (own price or the general one). */
  precioVenta: number
  precioGeneral: number
  /** The sede has its own price. */
  precioPropio: boolean
  /** Global switch (dueño/admin). */
  activo: boolean
  /** Enabled in the sede. */
  habilitado: boolean
  controlaStock: boolean
  /** Effective min stock in the sede. */
  stockMinimo: number
  categoria: string | null
  proveedor: string | null
  /** Live barcodes, comma separated. */
  codigos: string
  /** Thousandths, in the sede. */
  stock: number
  revisionPendiente: boolean
}

export interface FiltroProductos {
  busqueda?: string
  categoriaId?: string | null
  proveedorId?: string | null
  /** activos = active and enabled in the sede; faltantes = activos at or under their min stock. */
  estado?: 'activos' | 'inactivos' | 'todos' | 'faltantes'
  limite?: number
  desde?: number
}

const codigosVivos = and(
  eq(productoCodigos.productoId, productos.id),
  isNull(productoCodigos.deletedAt),
)

/** Escapes LIKE wildcards in user input (we use `\` as the escape char). */
const escaparLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)

/** Join conditions for the sede's own values and stock (left joins: no row = general / 0). */
export const enSede = (sedeId: string) => ({
  ps: and(
    eq(productoSede.productoId, productos.id),
    eq(productoSede.sedeId, sedeId),
    isNull(productoSede.deletedAt),
  ),
  stock: and(eq(stockActual.productoId, productos.id), eq(stockActual.sedeId, sedeId)),
})

/** Own price of the sede, or the general one (needs the `enSede().ps` left join). */
export const precioEfectivo = sql<number>`coalesce(${productoSede.precioVenta}, ${productos.precioVenta})`
/** Enabled in the sede (needs the `enSede().ps` left join; no row = enabled). */
export const habilitadoEnSede = sql<number>`coalesce(${productoSede.habilitado}, 1)`

/**
 * Paginated product list as seen from `sedeId`. `busqueda` matches name words (all of them,
 * any order) or a barcode prefix.
 */
export async function listarProductos(
  db: Db,
  sedeId: string,
  {
    busqueda = '',
    categoriaId,
    proveedorId,
    estado = 'activos',
    limite = 50,
    desde = 0,
  }: FiltroProductos = {},
): Promise<{ filas: ProductoFila[]; total: number }> {
  const join = enSede(sedeId)
  const activoYHabilitado = sql`(${productos.activo} = 1 and ${habilitadoEnSede} = 1)`
  const condiciones: (SQL | undefined)[] = [isNull(productos.deletedAt)]
  if (estado === 'activos') condiciones.push(activoYHabilitado)
  if (estado === 'inactivos') condiciones.push(sql`not ${activoYHabilitado}`)
  if (estado === 'faltantes') {
    const minimo = sql`coalesce(${productoSede.stockMinimo}, ${productos.stockMinimo})`
    condiciones.push(
      activoYHabilitado,
      eq(productos.controlaStock, true),
      sql`${minimo} > 0 and coalesce(${stockActual.stock}, 0) <= ${minimo}`,
    )
  }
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
        precioVenta: precioEfectivo,
        precioGeneral: productos.precioVenta,
        precioPropio: sql<number>`${productoSede.precioVenta} is not null`,
        activo: productos.activo,
        habilitado: habilitadoEnSede,
        controlaStock: productos.controlaStock,
        stockMinimo: sql<number>`coalesce(${productoSede.stockMinimo}, ${productos.stockMinimo})`,
        categoria: categorias.nombre,
        proveedor: proveedores.nombre,
        codigos: sql<string>`coalesce((select group_concat(${productoCodigos.codigo}, ', ') from ${productoCodigos} where ${codigosVivos}), '')`,
        stock: sql<number>`coalesce(${stockActual.stock}, 0)`,
        revisionPendiente: productos.revisionPendiente,
      })
      .from(productos)
      .leftJoin(productoSede, join.ps)
      .leftJoin(categorias, eq(categorias.id, productos.categoriaId))
      .leftJoin(proveedores, eq(proveedores.id, productos.proveedorId))
      .leftJoin(stockActual, join.stock)
      .where(where)
      .orderBy(asc(sql`lower(${productos.nombre})`))
      .limit(limite)
      .offset(desde),
    db
      .select({ n: count() })
      .from(productos)
      .leftJoin(productoSede, join.ps)
      .leftJoin(stockActual, join.stock)
      .where(where)
      .get(),
  ])
  return {
    filas: filas.map((f) => ({
      ...f,
      precioPropio: !!f.precioPropio,
      habilitado: !!f.habilitado,
    })),
    total: totalFila?.n ?? 0,
  }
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

export interface ValoresEnSede {
  sedeId: string
  sedeNombre: string
  habilitado: boolean
  /** Null = general price. */
  precioVenta: number | null
  /** Null = general min stock. */
  stockMinimo: number | null
}

export type ProductoDetalle = Producto & {
  codigos: string[]
  /** Stock in the sede it was asked from. */
  stock: number
  /** One entry per live sede (sedes without a row show the general values). */
  porSede: ValoresEnSede[]
  creadoPorNombre: string | null
}

export async function obtenerProducto(
  db: Db,
  id: string,
  sedeId: string,
): Promise<ProductoDetalle | null> {
  const p = await db
    .select()
    .from(productos)
    .where(and(eq(productos.id, id), isNull(productos.deletedAt)))
    .get()
  if (!p) return null
  const [codigos, stock, todasLasSedes, filasSede, creador] = await Promise.all([
    db
      .select({ codigo: productoCodigos.codigo })
      .from(productoCodigos)
      .where(and(eq(productoCodigos.productoId, id), isNull(productoCodigos.deletedAt)))
      .orderBy(asc(productoCodigos.createdAt)),
    db
      .select({ stock: stockActual.stock })
      .from(stockActual)
      .where(and(eq(stockActual.productoId, id), eq(stockActual.sedeId, sedeId)))
      .get(),
    db
      .select({ id: sedes.id, nombre: sedes.nombre })
      .from(sedes)
      .where(isNull(sedes.deletedAt))
      .orderBy(asc(sql`lower(${sedes.nombre})`)),
    db
      .select()
      .from(productoSede)
      .where(and(eq(productoSede.productoId, id), isNull(productoSede.deletedAt))),
    p.creadoPor
      ? db
          .select({ nombre: perfiles.nombre })
          .from(perfiles)
          .where(eq(perfiles.id, p.creadoPor))
          .get()
      : Promise.resolve(undefined),
  ])
  return {
    ...p,
    codigos: codigos.map((c) => c.codigo),
    stock: stock?.stock ?? 0,
    porSede: todasLasSedes.map((s) => {
      const f = filasSede.find((x) => x.sedeId === s.id)
      return {
        sedeId: s.id,
        sedeNombre: s.nombre,
        habilitado: f?.habilitado ?? true,
        precioVenta: f?.precioVenta ?? null,
        stockMinimo: f?.stockMinimo ?? null,
      }
    }),
    creadoPorNombre: creador?.nombre ?? null,
  }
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

const camposDescriptivos = (d: ProductoDatos) => ({
  nombre: d.nombre,
  categoriaId: d.categoriaId,
  proveedorId: d.proveedorId,
  unidadVenta: d.unidadVenta,
})

const camposGenerales = (d: ProductoDatos) => ({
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
  sedeId: string | null,
  anterior: { precio: number | null; costo: number | null } | null,
  nuevo: { precio: number; costo: number | null },
  motivo: string,
  now: Date,
) {
  const fila = {
    id: newId(),
    productoId,
    sedeId,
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

function insertValoresSede(
  db: Db,
  productoId: string,
  sedeId: string,
  valores: { habilitado: boolean; precioVenta: number | null; stockMinimo: number | null },
  now: Date,
) {
  const fila = { id: newId(), productoId, sedeId, ...valores, ...metaAlta(now) }
  return [
    db.insert(productoSede).values(fila),
    insertOutbox(db, 'producto_sede', fila.id, productoSede, fila, now),
  ] as const
}

/**
 * New product + barcodes + price history (+ optional initial stock in the actor's sede as
 * an `ajuste` with motivo "stock inicial"), all with their outbox rows in one batch.
 *
 * Created by an encargado (no `productos.precio_general`): no cost (unique per comercio,
 * dueño/admin only); the price is stored as general (it's mandatory) AND as the sede's own
 * price; the min stock goes ONLY to their sede (general stays 0); every other sede gets a
 * "disabled" row; pending review.
 */
export function crearProducto(db: Db, actor: Actor, input: ProductoInput, now = new Date()) {
  return enSerie(db, async () => {
    const rol = await exigirPermiso(db, actor, 'catalogo.abm')
    const general = can({ rol }, 'productos.precio_general')
    const datos = productoSchema.parse(input)
    await verificarCodigos(db, datos.codigos)
    await verificarReferencias(db, datos)

    const p = {
      id: newId(),
      ...camposDescriptivos(datos),
      ...camposGenerales(datos),
      ...(general ? {} : { costo: 0, margenBps: null, stockMinimo: 0 }),
      creadoPor: actor.perfilId,
      revisionPendiente: !general,
      ...metaAlta(now),
    } satisfies typeof productos.$inferInsert

    const otrasSedes = general
      ? []
      : await db
          .select({ id: sedes.id })
          .from(sedes)
          .where(and(isNull(sedes.deletedAt), ne(sedes.id, actor.sedeId)))
    const movimiento =
      datos.stockInicial && datos.stockInicial > 0
        ? ({
            id: newId(),
            productoId: p.id,
            sedeId: actor.sedeId,
            cajaId: actor.cajaId,
            tipo: 'ajuste',
            cantidad: datos.stockInicial,
            costoUnitario: p.costo,
            motivo: MOTIVO_STOCK_INICIAL,
            ventaId: null,
            compraId: null,
            perfilId: actor.perfilId,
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
        null,
        { precio: p.precioVenta, costo: p.costo },
        'alta',
        now,
      ),
      ...(general
        ? []
        : [
            ...insertValoresSede(
              db,
              p.id,
              actor.sedeId,
              {
                habilitado: true,
                precioVenta: p.precioVenta,
                stockMinimo: datos.stockMinimo > 0 ? datos.stockMinimo : null,
              },
              now,
            ),
            ...insertHistorial(
              db,
              actor,
              p.id,
              actor.sedeId,
              null,
              { precio: p.precioVenta, costo: null },
              'alta (encargado)',
              now,
            ),
            ...otrasSedes.flatMap((s) =>
              insertValoresSede(
                db,
                p.id,
                s.id,
                { habilitado: false, precioVenta: null, stockMinimo: null },
                now,
              ),
            ),
          ]),
      ...(movimiento
        ? [
            db.insert(movimientosStock).values(movimiento),
            insertOutbox(db, 'movimientos_stock', movimiento.id, movimientosStock, movimiento, now),
          ]
        : []),
    ])
    return p.id
  })
}

/**
 * Edits descriptive data (anyone with `catalogo.abm`), the general sale price (with
 * `productos.precio`, encargado included) and the rest of the general values —cost, margin,
 * IVA, min stock, stock control, active— (only with `productos.precio_general`). An actor
 * without a permission keeps the stored value for those fields. Removed barcodes are
 * soft-deleted, new ones inserted; a general price or cost change adds a `historial_precios`
 * row. `stockInicial` is ignored (stock moves through movements).
 */
export function actualizarProducto(
  db: Db,
  actor: Actor,
  id: string,
  input: ProductoInput,
  now = new Date(),
) {
  return enSerie(db, async () => {
    const rol = await exigirPermiso(db, actor, 'catalogo.abm')
    const datos = productoSchema.parse(input)
    const anterior = await db
      .select()
      .from(productos)
      .where(and(eq(productos.id, id), isNull(productos.deletedAt)))
      .get()
    if (!anterior) throw new ErrorNegocio('El producto no existe')
    const generales = camposGenerales(datos)
    // The general sale price can be changed with `productos.precio` (encargado included);
    // the cost, IVA, min stock, stock control and active switch need `productos.precio_general`
    // (dueño/admin). Margin is derived from the (unchanged) cost and the final price.
    const puedeGeneral = can({ rol }, 'productos.precio_general')
    const puedePrecio = puedeGeneral || can({ rol }, 'productos.precio')
    const protegidos = [
      'costo',
      'alicuotaIvaBps',
      'stockMinimo',
      'controlaStock',
      'activo',
    ] as const
    if (!puedeGeneral && protegidos.some((k) => generales[k] !== anterior[k])) {
      throw new ErrorNegocio(
        'El costo, el IVA, el stock mínimo y los demás valores generales solo los cambian el dueño o el admin. El precio de tu sede se edita en «Por sede».',
      )
    }
    if (!puedePrecio && generales.precioVenta !== anterior.precioVenta) {
      throw new ErrorNegocio(
        'El precio de venta solo lo cambian el dueño, el admin o la encargada.',
      )
    }
    const generales2 = puedeGeneral
      ? generales
      : { ...generales, margenBps: margenDesdePrecio(anterior.costo, generales.precioVenta) }
    await verificarCodigos(db, datos.codigos, id)
    await verificarReferencias(db, datos)

    const codigosAnteriores = await db
      .select()
      .from(productoCodigos)
      .where(and(eq(productoCodigos.productoId, id), isNull(productoCodigos.deletedAt)))
    const fila = {
      ...anterior,
      ...camposDescriptivos(datos),
      ...generales2,
      updatedAt: iso(now),
      version: anterior.version + 1,
    }
    const quitados = codigosAnteriores.filter((c) => !datos.codigos.includes(c.codigo))
    const agregados = datos.codigos.filter((c) => !codigosAnteriores.some((a) => a.codigo === c))
    const cambioPrecio = fila.precioVenta !== anterior.precioVenta || fila.costo !== anterior.costo

    await db.batch([
      db.update(productos).set(fila).where(eq(productos.id, id)),
      insertOutbox(db, 'productos', id, productos, fila, now),
      ...quitados.flatMap((c) => {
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
            null,
            { precio: anterior.precioVenta, costo: anterior.costo },
            { precio: fila.precioVenta, costo: fila.costo },
            'edición',
            now,
          )
        : []),
    ])
  })
}

/**
 * A sede's own values (enabled, own price, own min stock; null = general). Encargados only
 * in their sedes, and they don't set a per-sede own price (that's dueño/admin): they manage
 * the enable switch and the min stock. A row back to all-defaults is soft-deleted (no row =
 * general values). An own-price change adds a `historial_precios` row with the sede.
 */
export function guardarValoresSede(
  db: Db,
  actor: Actor,
  productoId: string,
  sedeId: string,
  valores: { habilitado: boolean; precioVenta: number | null; stockMinimo: number | null },
  now = new Date(),
) {
  return enSerie(db, async () => {
    const rol = await exigirPermiso(db, actor, 'productos.valores_sede', sedeId)
    const { habilitado, precioVenta, stockMinimo } = valores
    if (precioVenta !== null && (!Number.isSafeInteger(precioVenta) || precioVenta <= 0)) {
      throw new ErrorNegocio('Precio inválido')
    }
    if (stockMinimo !== null && (!Number.isSafeInteger(stockMinimo) || stockMinimo < 0)) {
      throw new ErrorNegocio('Stock mínimo inválido')
    }
    const producto = await db
      .select({ precioVenta: productos.precioVenta })
      .from(productos)
      .where(and(eq(productos.id, productoId), isNull(productos.deletedAt)))
      .get()
    if (!producto) throw new ErrorNegocio('El producto no existe')
    const anterior: ValoresSede | undefined = await db
      .select()
      .from(productoSede)
      .where(
        and(
          eq(productoSede.productoId, productoId),
          eq(productoSede.sedeId, sedeId),
          isNull(productoSede.deletedAt),
        ),
      )
      .get()

    const porDefecto = habilitado && precioVenta === null && stockMinimo === null
    const precioAntes = anterior?.precioVenta ?? null
    // The per-sede own price is set only by dueño/admin; the encargado manages the enable
    // switch and the sede's min stock, not a price that differs from the general one.
    if (precioVenta !== precioAntes && !can({ rol }, 'productos.precio_general')) {
      throw new ErrorNegocio(
        'El precio propio de la sede lo fijan el dueño o el admin. Vos podés habilitar el producto y fijar el stock mínimo de tu sede.',
      )
    }
    const ops = []
    if (anterior) {
      const fila = {
        ...anterior,
        habilitado,
        precioVenta,
        stockMinimo,
        ...(porDefecto ? { deletedAt: iso(now) } : {}),
        updatedAt: iso(now),
        version: anterior.version + 1,
      }
      ops.push(
        db.update(productoSede).set(fila).where(eq(productoSede.id, anterior.id)),
        insertOutbox(db, 'producto_sede', anterior.id, productoSede, fila, now),
      )
    } else if (!porDefecto) {
      ops.push(
        ...insertValoresSede(db, productoId, sedeId, { habilitado, precioVenta, stockMinimo }, now),
      )
    }
    if (precioVenta !== precioAntes) {
      ops.push(
        ...insertHistorial(
          db,
          actor,
          productoId,
          sedeId,
          { precio: precioAntes ?? producto.precioVenta, costo: null },
          { precio: precioVenta ?? producto.precioVenta, costo: null },
          precioVenta === null ? 'precio propio quitado' : 'precio propio',
          now,
        ),
      )
    }
    const [primero, ...resto] = ops
    if (primero) await db.batch([primero, ...resto])
  })
}

/** Global active switch (all sedes): dueño/admin. Per-sede enabling: `guardarValoresSede`. */
export function setProductoActivo(
  db: Db,
  actor: Actor,
  id: string,
  activo: boolean,
  now = new Date(),
) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'productos.precio_general')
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
  })
}

export interface ProductoPendiente {
  id: string
  nombre: string
  precioGeneral: number
  creadoPor: string | null
  createdAt: string
  /** Sedes where it's enabled (normally only the creator's). */
  sedesHabilitadas: string[]
}

/** Products created by encargados and not reviewed yet (dueño/admin view). */
export async function listarPendientesRevision(db: Db): Promise<ProductoPendiente[]> {
  const [pendientes, todasLasSedes, filas] = await Promise.all([
    db
      .select({
        id: productos.id,
        nombre: productos.nombre,
        precioGeneral: productos.precioVenta,
        creadoPor: perfiles.nombre,
        createdAt: productos.createdAt,
      })
      .from(productos)
      .leftJoin(perfiles, eq(perfiles.id, productos.creadoPor))
      .where(and(eq(productos.revisionPendiente, true), isNull(productos.deletedAt)))
      .orderBy(asc(productos.createdAt)),
    db.select({ id: sedes.id, nombre: sedes.nombre }).from(sedes).where(isNull(sedes.deletedAt)),
    db
      .select({
        productoId: productoSede.productoId,
        sedeId: productoSede.sedeId,
        habilitado: productoSede.habilitado,
      })
      .from(productoSede)
      .where(isNull(productoSede.deletedAt)),
  ])
  return pendientes.map((p) => ({
    ...p,
    sedesHabilitadas: todasLasSedes
      .filter((s) => {
        const f = filas.find((x) => x.productoId === p.id && x.sedeId === s.id)
        return f ? f.habilitado : true
      })
      .map((s) => s.nombre),
  }))
}

/**
 * "Revisar": marks an encargado's product as reviewed (the dueño/admin adjusts the general
 * price and per-sede values on the same screen before). Audited as `producto_revisado`.
 */
export function revisarProducto(db: Db, actor: Actor, id: string, now = new Date()) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'productos.revisar')
    const p = await db
      .select()
      .from(productos)
      .where(and(eq(productos.id, id), isNull(productos.deletedAt)))
      .get()
    if (!p) throw new ErrorNegocio('El producto no existe')
    if (!p.revisionPendiente) throw new ErrorNegocio('El producto ya estaba revisado')
    const fila = { ...p, revisionPendiente: false, updatedAt: iso(now), version: p.version + 1 }
    await db.batch([
      db.update(productos).set(fila).where(eq(productos.id, id)),
      insertOutbox(db, 'productos', id, productos, fila, now),
      ...insertEvento(
        db,
        actor,
        'producto_revisado',
        {
          producto_id: id,
          nombre: p.nombre,
          creado_por: p.creadoPor,
          precio_general: p.precioVenta,
        },
        now,
      ),
    ])
  })
}
