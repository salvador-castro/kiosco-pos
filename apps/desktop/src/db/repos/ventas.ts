import {
  cantidadDesdePrecio,
  cantidadEnCarrito,
  candidatosPlu,
  evaluarStock,
  leerEtiquetaBalanza,
  newId,
  numeroTicket,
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
  cajas,
  carritoActual,
  movimientosStock,
  perfiles,
  productoSede,
  sedes,
  productoCodigos,
  productos,
  stockActual,
  vales,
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
  siguienteNumero,
} from './comun'
import { enSede, habilitadoEnSede, precioEfectivo } from './productos'
import { exigirTurnoPropio, turnoAbierto } from './turnos'
import { emisorDeLaSede } from './sedes'

export interface ProductoEnCaja extends ProductoVendible {
  /** Current stock (thousandths). */
  stock: number
}

/** Products as sold in a sede: effective price, enabled flag and the sede's stock. */
function enCaja(db: Db, sedeId: string) {
  const join = enSede(sedeId)
  return db
    .select({
      id: productos.id,
      nombre: productos.nombre,
      unidadVenta: productos.unidadVenta,
      precioVenta: precioEfectivo,
      alicuotaIvaBps: productos.alicuotaIvaBps,
      controlaStock: productos.controlaStock,
      vendible: sql<number>`(${productos.activo} = 1 and ${habilitadoEnSede} = 1)`,
      stock: sql<number>`coalesce(${stockActual.stock}, 0)`,
    })
    .from(productos)
    .leftJoin(productoSede, join.ps)
    .leftJoin(stockActual, join.stock)
}

async function porCodigo(db: Db, sedeId: string, codigos: string[]) {
  return enCaja(db, sedeId)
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
  /** Deactivated, or not enabled in this sede. */
  | { tipo: 'inactivo'; nombre: string }
  | { tipo: 'no_encontrado' }

const aCaja = ({ vendible: _v, ...p }: { vendible: number } & ProductoEnCaja): ProductoEnCaja => p

/**
 * Scanner input in a sede: a scale label (if enabled and the PLU matches a weighed product)
 * or an exact barcode. Price = the sede's own or the general one.
 */
export async function buscarParaVenta(
  db: Db,
  sedeId: string,
  codigo: string,
  balanza: ConfigBalanza,
): Promise<ResultadoBusqueda> {
  const c = codigo.trim()
  const etiqueta = leerEtiquetaBalanza(c, balanza)
  if (etiqueta) {
    const p = await porCodigo(db, sedeId, candidatosPlu(etiqueta.plu))
    if (p && p.vendible && p.unidadVenta === 'kg') {
      const cantidad =
        etiqueta.tipo === 'peso'
          ? etiqueta.cantidad
          : cantidadDesdePrecio(etiqueta.precio, p.precioVenta)
      return { tipo: 'producto', producto: aCaja(p), cantidad }
    }
  }
  const p = await porCodigo(db, sedeId, [c])
  if (!p) return { tipo: 'no_encontrado' }
  if (!p.vendible) return { tipo: 'inactivo', nombre: p.nombre }
  return { tipo: 'producto', producto: aCaja(p), cantidad: null }
}

/** Name autocomplete for the register: products sellable in the sede, every word matches. */
export async function sugerenciasCaja(
  db: Db,
  sedeId: string,
  texto: string,
  limite = 8,
): Promise<ProductoEnCaja[]> {
  const palabras = texto.trim().split(/\s+/).filter(Boolean)
  if (palabras.length === 0) return []
  const filas = await enCaja(db, sedeId)
    .where(
      and(
        isNull(productos.deletedAt),
        sql`(${productos.activo} = 1 and ${habilitadoEnSede} = 1)`,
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

/** Current stock per product in a sede (thousandths). */
export async function stockDe(
  db: Db,
  sedeId: string,
  productoIds: string[],
): Promise<Map<string, number>> {
  if (productoIds.length === 0) return new Map()
  const filas = await db
    .select()
    .from(stockActual)
    .where(and(eq(stockActual.sedeId, sedeId), inArray(stockActual.productoId, productoIds)))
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
  const turno = await turnoAbierto(db, actor.cajaId)
  await db.batch([
    ...insertEvento(db, actor, 'item_quitado', detalleItem(item), now, null, turno?.id ?? null),
  ])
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
    const turno = await turnoAbierto(db, actor.cajaId)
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
        null,
        turno?.id ?? null,
      ),
      db.delete(carritoActual).where(eq(carritoActual.cajaId, actor.cajaId)),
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
      await db.delete(carritoActual).where(eq(carritoActual.cajaId, actor.cajaId))
      return
    }
    const fila = {
      cajaId: actor.cajaId,
      perfilId: actor.perfilId,
      carrito,
      canceladoEn: null,
      actualizadoEn: iso(now),
    }
    await db
      .insert(carritoActual)
      .values(fila)
      .onConflictDoUpdate({ target: carritoActual.cajaId, set: fila })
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
  caja: { cajaId: string; sedeId: string },
  now = new Date(),
): Promise<CarritoRecuperable | null> {
  const { cajaId, sedeId } = caja
  const fila = await db.select().from(carritoActual).where(eq(carritoActual.cajaId, cajaId)).get()
  if (!fila) return null
  const carrito = fila.carrito as Carrito
  if (carrito.items.length === 0) {
    await db.delete(carritoActual).where(eq(carritoActual.cajaId, cajaId))
    return null
  }
  if (!fila.canceladoEn) {
    const t = totales(carrito)
    await db.batch([
      ...insertEvento(
        db,
        { perfilId: fila.perfilId, cajaId, sedeId },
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
        .where(eq(carritoActual.cajaId, cajaId)),
    ])
  }
  return { perfilId: fila.perfilId, carrito, actualizadoEn: fila.actualizadoEn }
}

/** Discards an audited orphan cart (the user chose not to recover it). */
export async function descartarCarritoRecuperable(db: Db, cajaId: string) {
  await db
    .delete(carritoActual)
    .where(and(eq(carritoActual.cajaId, cajaId), sql`${carritoActual.canceladoEn} is not null`))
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
 * is sequential per caja (the unique index is the backstop).
 */
export function registrarVenta(db: Db, actor: Actor, datos: DatosVenta, now = new Date()) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'venta.cobrar')
    const { carrito } = datos
    if (carrito.items.length === 0) throw new ErrorNegocio('La venta no tiene ítems')
    // Only the shift owner sells in it.
    const turno = await exigirTurnoPropio(db, actor)

    const t = totales(carrito)
    const pagos = resolverPagos(t.total, datos.pagos)
    if (!pagos.ok) throw new ErrorNegocio(pagos.error)

    // Re-check the stock policy at charge time (stock may have moved since adding).
    if (datos.politicaStock === 'bloquear') {
      const stock = await stockDe(db, actor.sedeId, [
        ...new Set(carrito.items.map((i) => i.productoId)),
      ])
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

    const numero = await siguienteNumero(db, 'ventas', actor.cajaId)
    const ts = iso(now)
    const venta = {
      id: newId(),
      sedeId: actor.sedeId,
      cajaId: actor.cajaId,
      turnoId: turno.id,
      perfilId: actor.perfilId,
      numero,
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
    // The part left owed becomes a vale, numbered like the ticket (it's printed to sign).
    const montoVale = pagos.pagos
      .filter((p) => p.medio === 'vale')
      .reduce((acc, p) => acc + p.monto, 0)
    let vale: typeof vales.$inferInsert | null = null
    if (montoVale > 0) {
      const caja = await db
        .select({ numero: cajas.numero, sedeCodigo: sedes.codigo })
        .from(cajas)
        .innerJoin(sedes, eq(sedes.id, cajas.sedeId))
        .where(eq(cajas.id, actor.cajaId))
        .get()
      if (!caja) throw new ErrorNegocio('La caja no existe')
      vale = {
        id: newId(),
        ventaId: venta.id,
        numero: numeroTicket(caja.sedeCodigo, caja.numero, venta.numero),
        sedeId: actor.sedeId,
        cajaId: actor.cajaId,
        perfilId: actor.perfilId,
        monto: montoVale,
        createdAt: ts,
      }
    }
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
            sedeId: actor.sedeId,
            cajaId: actor.cajaId,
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
            turno.id,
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
            turno.id,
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
      ...(vale
        ? [db.insert(vales).values(vale), insertOutbox(db, 'vales', vale.id, vales, vale, now)]
        : []),
      ...eventos,
      db.delete(carritoActual).where(eq(carritoActual.cajaId, actor.cajaId)),
    ])
    return {
      id: venta.id,
      numero: venta.numero,
      total: venta.total,
      vuelto: pagos.vuelto,
      /** Set when part of the sale was left on a vale (print it to sign). */
      valeId: vale?.id ?? null,
    }
  })
}

export interface AnulacionVenta {
  ventaId: string
  motivo: string
  /** Encargado/dueño/admin who authorized it (PIN already checked by the dialog). */
  autorizadoPor: string
}

/**
 * Voids a completed sale from the register: marks it `anulada`, puts its stock back and
 * audits it, in one batch. The sale must be in the caja's open shift and have no vale (a
 * vale is settled by collecting it, not here). Its payments drop out of the shift's
 * expected cash automatically (the shift sums only completed sales), so a cash refund needs
 * no separate movement; card and transfer refunds are handled outside the system. The
 * server issues the credit note on the next sync, seeing estado `anulada`; the caller then
 * asks for it to print.
 */
export function anularVenta(db: Db, actor: Actor, datos: AnulacionVenta, now = new Date()) {
  return enSerie(db, async () => {
    // A cashier may start it; the encargado PIN is the real gate.
    await exigirPermiso(db, actor, 'venta.cobrar')
    const motivo = datos.motivo.trim()
    if (motivo.length < 3) throw new ErrorNegocio('Escribí el motivo de la anulación')
    await exigirPermiso(db, { ...actor, perfilId: datos.autorizadoPor }, 'venta.anular').catch(
      () => {
        throw new ErrorNegocio('Quien autorizó no puede anular ventas en esta sede')
      },
    )
    const venta = await db.select().from(ventas).where(eq(ventas.id, datos.ventaId)).get()
    if (!venta) throw new ErrorNegocio('La venta no existe')
    if (venta.cajaId !== actor.cajaId) throw new ErrorNegocio('La venta es de otra caja')
    if (venta.estado !== 'completada') throw new ErrorNegocio('La venta ya estaba anulada')
    const turno = await turnoAbierto(db, actor.cajaId)
    if (!turno || venta.turnoId !== turno.id) {
      throw new ErrorNegocio('Solo se anulan ventas del turno abierto de esta caja')
    }
    const vale = await db
      .select({ id: vales.id })
      .from(vales)
      .where(eq(vales.ventaId, venta.id))
      .get()
    if (vale) throw new ErrorNegocio('La venta tiene un vale: cobralo o anulá el vale primero')

    const ts = iso(now)
    const anulada = {
      ...venta,
      estado: 'anulada' as const,
      updatedAt: ts,
      version: venta.version + 1,
    }
    // One reversing movement per item the sale took out of stock.
    const movs = await db
      .select()
      .from(movimientosStock)
      .where(and(eq(movimientosStock.ventaId, venta.id), eq(movimientosStock.tipo, 'venta')))
    const reversas = movs.map(
      (m) =>
        ({
          id: newId(),
          productoId: m.productoId,
          tipo: 'anulacion',
          cantidad: -m.cantidad,
          costoUnitario: null,
          motivo: `Anulación venta #${venta.numero}`,
          ventaId: venta.id,
          compraId: null,
          recepcionId: null,
          perfilId: actor.perfilId,
          sedeId: actor.sedeId,
          cajaId: actor.cajaId,
          createdAt: ts,
        }) satisfies typeof movimientosStock.$inferInsert,
    )
    await db.batch([
      db
        .update(ventas)
        .set({ estado: anulada.estado, updatedAt: anulada.updatedAt, version: anulada.version })
        .where(eq(ventas.id, venta.id)),
      insertOutbox(db, 'ventas', venta.id, ventas, anulada, now),
      ...reversas.flatMap((m) => [
        db.insert(movimientosStock).values(m),
        insertOutbox(db, 'movimientos_stock', m.id, movimientosStock, m, now),
      ]),
      ...insertEvento(
        db,
        actor,
        'venta_anulada',
        { venta_id: venta.id, numero: venta.numero, total: venta.total, motivo },
        now,
        datos.autorizadoPor,
        turno.id,
      ),
    ])
    return { id: venta.id, numero: venta.numero, total: venta.total }
  })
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
      cajaNombre: cajas.nombre,
      cajaNumero: cajas.numero,
      sedeId: sedes.id,
      sedeNombre: sedes.nombre,
      sedeCodigo: sedes.codigo,
      sedeDomicilio: sedes.domicilio,
    })
    .from(ventas)
    .innerJoin(perfiles, eq(perfiles.id, ventas.perfilId))
    .innerJoin(cajas, eq(cajas.id, ventas.cajaId))
    .innerJoin(sedes, eq(sedes.id, ventas.sedeId))
    .where(eq(ventas.id, ventaId))
    .get()
  if (!v) throw new ErrorNegocio('La venta no existe')
  const [c, items, pagos] = await Promise.all([
    emisorDeLaSede(db, v.sedeId),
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
    comercio: { nombre: c.nombre },
    emisor: c.emisor,
    sede: { nombre: v.sedeNombre, codigo: v.sedeCodigo, domicilio: v.sedeDomicilio },
    caja: { nombre: v.cajaNombre, numero: v.cajaNumero },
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

/** Last completed sale of this caja (F10 reprint), or null. */
export async function ultimaVenta(
  db: Db,
  cajaId: string,
): Promise<{ id: string; numero: number } | null> {
  const v = await db
    .select({ id: ventas.id, numero: ventas.numero })
    .from(ventas)
    .where(and(eq(ventas.cajaId, cajaId), eq(ventas.estado, 'completada')))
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
      null,
      (await turnoAbierto(db, actor.cajaId))?.id ?? null,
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
  const turno = await turnoAbierto(db, actor.cajaId)
  await db.batch([
    ...insertEvento(db, actor, 'cajon_abierto_manual', {}, now, autorizadoPor, turno?.id ?? null),
  ])
}
