import {
  cantidadDesdePrecio,
  cantidadEnCarrito,
  candidatosPlu,
  evaluarStock,
  leerEtiquetaBalanza,
  newId,
  resolverPagos,
  subtotalLinea,
  totales,
  type Carrito,
  type ConfigBalanza,
  type ItemCarrito,
  type PagoIngresado,
  type PoliticaStockNegativo,
  type ProductoVendible,
} from '@kiosco/shared'
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Db } from '../proxy'
import {
  carritoActual,
  comercio,
  movimientosStock,
  perfiles,
  terminal,
  productoCodigos,
  productos,
  stockActual,
  ventaItems,
  ventaPagos,
  ventas,
} from '../schema'
import {
  ErrorNegocio,
  enSerie,
  exigirPermiso,
  insertEvento,
  insertOutbox,
  iso,
  metaAlta,
  type Actor,
} from './comun'
import { turnoAbierto } from './turnos'

export interface ProductoEnCaja extends ProductoVendible {
  /** Current stock (thousandths). */
  stock: number
}

const columnasCaja = {
  id: productos.id,
  nombre: productos.nombre,
  unidadVenta: productos.unidadVenta,
  precioVenta: productos.precioVenta,
  alicuotaIvaBps: productos.alicuotaIvaBps,
  controlaStock: productos.controlaStock,
  activo: productos.activo,
  stock: sql<number>`coalesce(${stockActual.stock}, 0)`,
}

function conStock(db: Db) {
  return db
    .select(columnasCaja)
    .from(productos)
    .leftJoin(stockActual, eq(stockActual.productoId, productos.id))
}

async function porCodigo(db: Db, codigos: string[]) {
  return conStock(db)
    .innerJoin(productoCodigos, eq(productoCodigos.productoId, productos.id))
    .where(
      and(
        inArray(productoCodigos.codigo, codigos),
        isNull(productoCodigos.deletedAt),
        isNull(productos.deletedAt),
      ),
    )
    .get()
}

export type ResultadoBusqueda =
  | {
      tipo: 'producto'
      producto: ProductoEnCaja
      /** Quantity read from a scale label (thousandths), or null to use the default. */
      cantidad: number | null
    }
  | { tipo: 'inactivo'; nombre: string }
  | { tipo: 'no_encontrado' }

const aCaja = ({ activo: _a, ...p }: { activo: boolean } & ProductoEnCaja): ProductoEnCaja => p

/**
 * Scanner input: a scale label (if enabled and the PLU matches a weighed product) or an
 * exact barcode.
 */
export async function buscarParaVenta(
  db: Db,
  codigo: string,
  balanza: ConfigBalanza,
): Promise<ResultadoBusqueda> {
  const c = codigo.trim()
  const etiqueta = leerEtiquetaBalanza(c, balanza)
  if (etiqueta) {
    const p = await porCodigo(db, candidatosPlu(etiqueta.plu))
    if (p && p.activo && p.unidadVenta === 'kg') {
      const cantidad =
        etiqueta.tipo === 'peso'
          ? etiqueta.cantidad
          : cantidadDesdePrecio(etiqueta.precio, p.precioVenta)
      return { tipo: 'producto', producto: aCaja(p), cantidad }
    }
  }
  const p = await porCodigo(db, [c])
  if (!p) return { tipo: 'no_encontrado' }
  if (!p.activo) return { tipo: 'inactivo', nombre: p.nombre }
  return { tipo: 'producto', producto: aCaja(p), cantidad: null }
}

/** Name autocomplete for the cash register: active products, every word must match. */
export async function sugerenciasCaja(
  db: Db,
  texto: string,
  limite = 8,
): Promise<ProductoEnCaja[]> {
  const palabras = texto.trim().split(/\s+/).filter(Boolean)
  if (palabras.length === 0) return []
  const filas = await conStock(db)
    .where(
      and(
        isNull(productos.deletedAt),
        eq(productos.activo, true),
        ...palabras.map(
          (p) =>
            sql`${productos.nombre} like ${`%${p.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`} escape '\\'`,
        ),
      ),
    )
    .orderBy(asc(sql`lower(${productos.nombre})`))
    .limit(limite)
  return filas.map(aCaja)
}

/** Current stock per product (thousandths). */
export async function stockDe(db: Db, productoIds: string[]): Promise<Map<string, number>> {
  if (productoIds.length === 0) return new Map()
  const filas = await db
    .select()
    .from(stockActual)
    .where(inArray(stockActual.productoId, productoIds))
  return new Map(filas.map((f) => [f.productoId, f.stock]))
}

// ---------------------------------------------------------------------------
// Auditoría
// ---------------------------------------------------------------------------

type Detalle = Record<string, string | number | boolean | null>

const detalleItem = (i: ItemCarrito): Detalle => ({
  producto_id: i.productoId,
  descripcion: i.descripcion,
  cantidad: i.cantidad,
  precio_unitario: i.precioUnitario,
  monto: subtotalLinea(i),
})

/** F8: removing an item before charging is free for everyone, but always audited. */
export async function registrarItemQuitado(
  db: Db,
  actor: Actor,
  item: ItemCarrito,
  now = new Date(),
) {
  await db.batch([...insertEvento(db, actor, 'item_quitado', detalleItem(item), now)])
}

export type MotivoCancelacion =
  'cancelada' | 'cambio de usuario' | 'cierre de la app' | 'cierre inesperado'

/**
 * Esc / user change / app close / crash: no sale is created, only a `venta_cancelada`
 * event with the full cart (items as JSON), and the snapshot is cleared.
 * `actor.perfilId` is the user who was building the cart.
 */
export function registrarVentaCancelada(
  db: Db,
  actor: Actor,
  carrito: Carrito,
  motivo: MotivoCancelacion,
  extra: Detalle = {},
  now = new Date(),
) {
  return enSerie(db, async () => {
    const t = totales(carrito)
    await db.batch([
      ...insertEvento(
        db,
        actor,
        'venta_cancelada',
        {
          motivo,
          items: JSON.stringify(carrito.items.map(detalleItem)),
          lineas: carrito.items.length,
          subtotal: t.subtotal,
          descuento: t.descuento,
          total: t.total,
          ...extra,
        },
        now,
      ),
      db.delete(carritoActual).where(eq(carritoActual.terminalId, actor.terminalId)),
    ])
  })
}

// ---------------------------------------------------------------------------
// Snapshot del carrito (antifraude: cierre de la app con un carrito armado)
// ---------------------------------------------------------------------------

/** Rewrites the snapshot on every cart change; an empty cart deletes it. */
export function guardarCarrito(db: Db, actor: Actor, carrito: Carrito, now = new Date()) {
  // Same queue as registrarVenta: a pending snapshot write can never land after the sale
  // and resurrect a cart that was already charged.
  return enSerie(db, async () => {
    if (carrito.items.length === 0) {
      await db.delete(carritoActual).where(eq(carritoActual.terminalId, actor.terminalId))
      return
    }
    const fila = {
      terminalId: actor.terminalId,
      perfilId: actor.perfilId,
      carrito,
      canceladoEn: null,
      actualizadoEn: iso(now),
    }
    await db
      .insert(carritoActual)
      .values(fila)
      .onConflictDoUpdate({ target: carritoActual.terminalId, set: fila })
  })
}

export interface CarritoRecuperable {
  perfilId: string
  carrito: Carrito
  actualizadoEn: string
}

/**
 * At startup: a snapshot with items means the app died with a cart. It's audited as
 * `venta_cancelada` ("cierre inesperado") right away and kept, marked, only so the
 * user can choose to recover it. Idempotent: an already audited snapshot isn't audited
 * again.
 */
export async function auditarCarritoHuerfano(
  db: Db,
  terminalId: string,
  now = new Date(),
): Promise<CarritoRecuperable | null> {
  const fila = await db
    .select()
    .from(carritoActual)
    .where(eq(carritoActual.terminalId, terminalId))
    .get()
  if (!fila) return null
  const carrito = fila.carrito as Carrito
  if (carrito.items.length === 0) {
    await db.delete(carritoActual).where(eq(carritoActual.terminalId, terminalId))
    return null
  }
  if (!fila.canceladoEn) {
    const t = totales(carrito)
    await db.batch([
      ...insertEvento(
        db,
        { perfilId: fila.perfilId, terminalId },
        'venta_cancelada',
        {
          motivo: 'cierre inesperado',
          items: JSON.stringify(carrito.items.map(detalleItem)),
          lineas: carrito.items.length,
          subtotal: t.subtotal,
          descuento: t.descuento,
          total: t.total,
          ultimo_cambio: fila.actualizadoEn,
        },
        now,
      ),
      db
        .update(carritoActual)
        .set({ canceladoEn: iso(now) })
        .where(eq(carritoActual.terminalId, terminalId)),
    ])
  }
  return { perfilId: fila.perfilId, carrito, actualizadoEn: fila.actualizadoEn }
}

/** Discards an audited orphan cart (the user chose not to recover it). */
export async function descartarCarritoRecuperable(db: Db, terminalId: string) {
  await db
    .delete(carritoActual)
    .where(
      and(eq(carritoActual.terminalId, terminalId), sql`${carritoActual.canceladoEn} is not null`),
    )
}

// ---------------------------------------------------------------------------
// Registrar la venta
// ---------------------------------------------------------------------------

export interface DatosVenta {
  carrito: Carrito
  pagos: PagoIngresado[]
  politicaStock: PoliticaStockNegativo
}

/**
 * Charges the cart: venta + items + pagos + stock movements + audit events (F6/F9) and
 * their outbox rows in ONE batch; clears the cart snapshot. Serialized so the sale number
 * is sequential per terminal (the unique index is the backstop).
 */
export function registrarVenta(db: Db, actor: Actor, datos: DatosVenta, now = new Date()) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'venta.cobrar')
    const { carrito } = datos
    if (carrito.items.length === 0) throw new ErrorNegocio('La venta no tiene ítems')
    const turno = await turnoAbierto(db, actor.terminalId)
    if (!turno) throw new ErrorNegocio('No hay un turno abierto en esta caja')

    const t = totales(carrito)
    const pagos = resolverPagos(t.total, datos.pagos)
    if (!pagos.ok) throw new ErrorNegocio(pagos.error)

    // Re-check the stock policy at charge time (stock may have moved since adding).
    if (datos.politicaStock === 'bloquear') {
      const stock = await stockDe(db, [...new Set(carrito.items.map((i) => i.productoId))])
      const sinStock = carrito.items.find(
        (i) =>
          evaluarStock(
            'bloquear',
            i.controlaStock,
            stock.get(i.productoId) ?? 0,
            cantidadEnCarrito(carrito, i.productoId),
          ) === 'bloqueo',
      )
      if (sinStock) throw new ErrorNegocio(`No hay stock suficiente de ${sinStock.descripcion}`)
    }

    const ultima = await db
      .select({ numero: ventas.numero })
      .from(ventas)
      .where(eq(ventas.terminalId, actor.terminalId))
      .orderBy(desc(ventas.numero))
      .get()
    const ts = iso(now)
    const venta = {
      id: newId(),
      terminalId: actor.terminalId,
      sesionId: turno.id,
      perfilId: actor.perfilId,
      numero: (ultima?.numero ?? 0) + 1,
      fecha: ts,
      subtotal: t.subtotal,
      descuento: t.descuento,
      total: t.total,
      estado: 'completada' as const,
      tipoComprobante: null,
      puntoVenta: null,
      numeroComprobante: null,
      cae: null,
      caeVencimiento: null,
      estadoFiscal: 'no_fiscal' as const,
      observacionesFiscales: null,
      intentosFiscales: 0,
      clienteDocTipo: null,
      clienteDocNro: null,
      ...metaAlta(now),
    } satisfies typeof ventas.$inferInsert

    const items = carrito.items.map(
      (i, orden) =>
        ({
          id: i.id,
          ventaId: venta.id,
          productoId: i.productoId,
          descripcion: i.descripcion,
          cantidad: i.cantidad,
          unidadVenta: i.unidadVenta,
          precioUnitario: i.precioUnitario,
          precioOriginal: i.precioOriginal,
          alicuotaIvaBps: i.alicuotaIvaBps,
          descuento: 0,
          subtotal: subtotalLinea(i),
          orden,
          createdAt: ts,
        }) satisfies typeof ventaItems.$inferInsert,
    )
    const filasPagos = pagos.pagos.map(
      (p) =>
        ({
          id: newId(),
          ventaId: venta.id,
          medio: p.medio,
          monto: p.monto,
          vuelto: p.vuelto,
          createdAt: ts,
        }) satisfies typeof ventaPagos.$inferInsert,
    )
    const movimientos = carrito.items
      .filter((i) => i.controlaStock)
      .map(
        (i) =>
          ({
            id: newId(),
            productoId: i.productoId,
            tipo: 'venta',
            cantidad: -i.cantidad,
            costoUnitario: null,
            motivo: null,
            ventaId: venta.id,
            compraId: null,
            perfilId: actor.perfilId,
            terminalId: actor.terminalId,
            createdAt: ts,
          }) satisfies typeof movimientosStock.$inferInsert,
      )

    const eventos = [
      ...carrito.items
        .filter((i) => i.precioOriginal !== null)
        .flatMap((i) =>
          insertEvento(
            db,
            actor,
            'precio_modificado',
            { ...detalleItem(i), precio_original: i.precioOriginal, venta_id: venta.id },
            now,
            i.precioAutorizadoPor,
          ),
        ),
      ...(carrito.descuento && t.descuento > 0
        ? insertEvento(
            db,
            actor,
            'descuento_aplicado',
            {
              tipo: carrito.descuento.tipo,
              valor: carrito.descuento.valor,
              monto: t.descuento,
              subtotal: t.subtotal,
              venta_id: venta.id,
            },
            now,
            carrito.descuento.autorizadoPor,
          )
        : []),
    ]

    await db.batch([
      db.insert(ventas).values(venta),
      insertOutbox(db, 'ventas', venta.id, ventas, venta, now),
      ...items.flatMap((i) => [
        db.insert(ventaItems).values(i),
        insertOutbox(db, 'venta_items', i.id, ventaItems, i, now),
      ]),
      ...filasPagos.flatMap((p) => [
        db.insert(ventaPagos).values(p),
        insertOutbox(db, 'venta_pagos', p.id, ventaPagos, p, now),
      ]),
      ...movimientos.flatMap((m) => [
        db.insert(movimientosStock).values(m),
        insertOutbox(db, 'movimientos_stock', m.id, movimientosStock, m, now),
      ]),
      ...eventos,
      db.delete(carritoActual).where(eq(carritoActual.terminalId, actor.terminalId)),
    ])
    return { id: venta.id, numero: venta.numero, total: venta.total, vuelto: pagos.vuelto }
  })
}

/** Rows still waiting to be synced (status bar). */
export async function pendientesSync(db: Db): Promise<number> {
  const r = await db.get<[number]>(sql`select count(*) from outbox where enviado_en is null`)
  return r?.[0] ?? 0
}

// ---------------------------------------------------------------------------
// Ticket
// ---------------------------------------------------------------------------

/** Everything the ticket prints for a sale (see src/impresion/ticket.ts `VentaTicket`). */
export async function ventaParaTicket(db: Db, ventaId: string) {
  const v = await db
    .select({
      numero: ventas.numero,
      fecha: ventas.fecha,
      subtotal: ventas.subtotal,
      descuento: ventas.descuento,
      total: ventas.total,
      cajero: perfiles.nombre,
      terminalNombre: terminal.nombre,
      terminalNumero: terminal.numero,
    })
    .from(ventas)
    .innerJoin(perfiles, eq(perfiles.id, ventas.perfilId))
    .innerJoin(terminal, eq(terminal.id, ventas.terminalId))
    .where(eq(ventas.id, ventaId))
    .get()
  if (!v) throw new ErrorNegocio('La venta no existe')
  const [c, items, pagos] = await Promise.all([
    db
      .select({ nombre: comercio.razonSocial, domicilio: comercio.domicilio, cuit: comercio.cuit })
      .from(comercio)
      .where(isNull(comercio.deletedAt))
      .get(),
    db
      .select({
        descripcion: ventaItems.descripcion,
        cantidad: ventaItems.cantidad,
        unidadVenta: ventaItems.unidadVenta,
        precioUnitario: ventaItems.precioUnitario,
        subtotal: ventaItems.subtotal,
      })
      .from(ventaItems)
      .where(eq(ventaItems.ventaId, ventaId))
      .orderBy(asc(ventaItems.orden)),
    db
      .select({ medio: ventaPagos.medio, monto: ventaPagos.monto, vuelto: ventaPagos.vuelto })
      .from(ventaPagos)
      .where(eq(ventaPagos.ventaId, ventaId))
      .orderBy(asc(ventaPagos.createdAt)),
  ])
  return {
    comercio: c ?? { nombre: '', domicilio: null, cuit: null },
    terminal: { nombre: v.terminalNombre, numero: v.terminalNumero },
    venta: {
      numero: v.numero,
      fecha: v.fecha,
      subtotal: v.subtotal,
      descuento: v.descuento,
      total: v.total,
    },
    cajero: v.cajero,
    items,
    pagos,
  }
}

/** Last completed sale of this terminal (F10 reprint), or null. */
export async function ultimaVenta(
  db: Db,
  terminalId: string,
): Promise<{ id: string; numero: number } | null> {
  const v = await db
    .select({ id: ventas.id, numero: ventas.numero })
    .from(ventas)
    .where(and(eq(ventas.terminalId, terminalId), eq(ventas.estado, 'completada')))
    .orderBy(desc(ventas.numero))
    .get()
  return v ?? null
}

/** A reprint is audited so tickets can't be duplicated without a trace. */
export async function registrarReimpresion(
  db: Db,
  actor: Actor,
  venta: { id: string; numero: number },
  now = new Date(),
) {
  await db.batch([
    ...insertEvento(
      db,
      actor,
      'ticket_reimpreso',
      { venta_id: venta.id, numero: venta.numero },
      now,
    ),
  ])
}

/**
 * Opening the drawer without a sale: always audited, with who authorized it (an
 * encargado/admin; when the actor is one, themself).
 */
export async function registrarCajonManual(
  db: Db,
  actor: Actor,
  autorizadoPor: string,
  now = new Date(),
) {
  await db.batch([...insertEvento(db, actor, 'cajon_abierto_manual', {}, now, autorizadoPor)])
}
