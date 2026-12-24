/**
 * Stock in the caja: adjustments and losses, a product's movement history, and receiving
 * the envíos the panel sends to this sede. Every write goes with its outbox rows in one
 * batch. Stock = SUM(movimientos_stock.cantidad) per sede (view `stock_actual`).
 */
import {
  ajusteStockSchema,
  newId,
  type AjusteStock,
  type TipoMovimientoStock,
} from '@kiosco/shared'
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Db } from '../proxy'
import {
  envioItems,
  envios,
  movimientosStock,
  perfiles,
  productos,
  recepciones,
  stockActual,
} from '../schema'
import { enSerie, ErrorNegocio, exigirPermiso, insertOutbox, iso, type Actor } from './comun'

/** Records an `ajuste` (signed) or `merma` (stored as an exit) in the actor's sede. */
export function registrarAjusteStock(db: Db, actor: Actor, input: AjusteStock, now = new Date()) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'stock.gestionar')
    const d = ajusteStockSchema.parse(input)
    const p = await db
      .select({ costo: productos.costo, controlaStock: productos.controlaStock })
      .from(productos)
      .where(and(eq(productos.id, d.productoId), isNull(productos.deletedAt)))
      .get()
    if (!p) throw new ErrorNegocio('El producto no existe')
    const m = {
      id: newId(),
      productoId: d.productoId,
      sedeId: actor.sedeId,
      cajaId: actor.cajaId,
      tipo: d.tipo,
      cantidad: d.tipo === 'merma' ? -d.cantidad : d.cantidad,
      costoUnitario: p.costo,
      motivo: d.motivo,
      ventaId: null,
      compraId: null,
      recepcionId: null,
      perfilId: actor.perfilId,
      createdAt: iso(now),
    } satisfies typeof movimientosStock.$inferInsert
    await db.batch([
      db.insert(movimientosStock).values(m),
      insertOutbox(db, 'movimientos_stock', m.id, movimientosStock, m, now),
    ])
    return m.id
  })
}

export interface MovimientoFila {
  id: string
  tipo: TipoMovimientoStock
  cantidad: number
  motivo: string | null
  perfil: string | null
  /** The sale's number when it comes from a sale made on this PC. */
  ventaId: string | null
  createdAt: string
}

/** A product's latest movements in a sede, newest first, and its current stock. */
export async function historialStock(
  db: Db,
  productoId: string,
  sedeId: string,
  limite = 200,
): Promise<{ stock: number; movimientos: MovimientoFila[] }> {
  const [stock, movimientos] = await Promise.all([
    db
      .select({ stock: stockActual.stock })
      .from(stockActual)
      .where(and(eq(stockActual.productoId, productoId), eq(stockActual.sedeId, sedeId)))
      .get(),
    db
      .select({
        id: movimientosStock.id,
        tipo: movimientosStock.tipo,
        cantidad: movimientosStock.cantidad,
        motivo: movimientosStock.motivo,
        perfil: perfiles.nombre,
        ventaId: movimientosStock.ventaId,
        createdAt: movimientosStock.createdAt,
      })
      .from(movimientosStock)
      .leftJoin(perfiles, eq(perfiles.id, movimientosStock.perfilId))
      .where(and(eq(movimientosStock.productoId, productoId), eq(movimientosStock.sedeId, sedeId)))
      .orderBy(desc(movimientosStock.createdAt), desc(movimientosStock.id))
      .limit(limite),
  ])
  return { stock: stock?.stock ?? 0, movimientos }
}

export interface EnvioPendiente {
  id: string
  numero: number
  notas: string | null
  createdAt: string
  items: {
    productoId: string
    nombre: string
    unidadVenta: 'unidad' | 'kg'
    cantidad: number
  }[]
}

/** Envíos of the sede not received yet (anulados and received ones don't show). */
export async function enviosPendientes(db: Db, sedeId: string): Promise<EnvioPendiente[]> {
  const filas = await db
    .select({
      id: envios.id,
      numero: envios.numero,
      notas: envios.notas,
      createdAt: envios.createdAt,
    })
    .from(envios)
    .where(and(eq(envios.sedeId, sedeId), eq(envios.estado, 'pendiente'), isNull(envios.deletedAt)))
    .orderBy(asc(envios.numero))
  if (!filas.length) return []
  const items = await db
    .select({
      envioId: envioItems.envioId,
      productoId: envioItems.productoId,
      nombre: productos.nombre,
      unidadVenta: productos.unidadVenta,
      cantidad: envioItems.cantidad,
    })
    .from(envioItems)
    .innerJoin(productos, eq(productos.id, envioItems.productoId))
    .where(
      inArray(
        envioItems.envioId,
        filas.map((f) => f.id),
      ),
    )
    .orderBy(asc(sql`lower(${productos.nombre})`))
  return filas.map((f) => ({
    ...f,
    items: items.filter((i) => i.envioId === f.id).map(({ envioId: _, ...i }) => i),
  }))
}

export interface RecepcionInput {
  envioId: string
  /** What actually arrived per product (thousandths, ≥ 0; 0 = nothing arrived). */
  recibido: { productoId: string; cantidad: number }[]
  notas: string | null
}

/**
 * Receives an envío: the reception, one `recepcion` movement per product that arrived
 * (what was counted, which may differ from what was sent) and the envío marked received
 * locally (the server does the same when the reception arrives, and it comes back down).
 * A difference with what was sent requires a note.
 */
export function recibirEnvio(db: Db, actor: Actor, input: RecepcionInput, now = new Date()) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'envios.recibir')
    const e = await db
      .select({ id: envios.id, sedeId: envios.sedeId, estado: envios.estado })
      .from(envios)
      .where(eq(envios.id, input.envioId))
      .get()
    if (!e || e.sedeId !== actor.sedeId) throw new ErrorNegocio('El envío no es de esta sede')
    if (e.estado !== 'pendiente') {
      throw new ErrorNegocio(
        e.estado === 'anulado' ? 'El envío fue anulado' : 'El envío ya se recibió',
      )
    }
    const ya = await db
      .select({ id: recepciones.id })
      .from(recepciones)
      .where(eq(recepciones.envioId, e.id))
      .get()
    if (ya) throw new ErrorNegocio('El envío ya se recibió')

    const enviados = await db
      .select({ productoId: envioItems.productoId, cantidad: envioItems.cantidad })
      .from(envioItems)
      .where(eq(envioItems.envioId, e.id))
    const porProducto = new Map(input.recibido.map((r) => [r.productoId, r.cantidad]))
    for (const [productoId, cantidad] of porProducto) {
      if (!enviados.some((x) => x.productoId === productoId)) {
        throw new ErrorNegocio('Hay un producto que no está en el envío')
      }
      if (!Number.isInteger(cantidad) || cantidad < 0) throw new ErrorNegocio('Cantidad inválida')
    }
    const conDiferencia = enviados.some(
      (x) => (porProducto.get(x.productoId) ?? x.cantidad) !== x.cantidad,
    )
    const notas = input.notas?.trim() || null
    if (conDiferencia && !notas) {
      throw new ErrorNegocio('Lo recibido no coincide con lo enviado: anotá qué pasó')
    }

    const r = {
      id: newId(),
      envioId: e.id,
      sedeId: actor.sedeId,
      cajaId: actor.cajaId,
      perfilId: actor.perfilId,
      notas,
      createdAt: iso(now),
    } satisfies typeof recepciones.$inferInsert
    const movimientos = enviados
      .map((x) => ({
        productoId: x.productoId,
        cantidad: porProducto.get(x.productoId) ?? x.cantidad,
      }))
      .filter((x) => x.cantidad > 0)
      .map(
        (x) =>
          ({
            id: newId(),
            productoId: x.productoId,
            sedeId: actor.sedeId,
            cajaId: actor.cajaId,
            tipo: 'recepcion',
            cantidad: x.cantidad,
            costoUnitario: null,
            motivo: null,
            ventaId: null,
            compraId: null,
            recepcionId: r.id,
            perfilId: actor.perfilId,
            createdAt: iso(now),
          }) satisfies typeof movimientosStock.$inferInsert,
      )
    await db.batch([
      db.insert(recepciones).values(r),
      insertOutbox(db, 'recepciones', r.id, recepciones, r, now),
      ...movimientos.flatMap((m) => [
        db.insert(movimientosStock).values(m),
        insertOutbox(db, 'movimientos_stock', m.id, movimientosStock, m, now),
      ]),
      db
        .update(envios)
        .set({
          estado: 'recibido',
          recibidoEn: iso(now),
          recibidoPor: actor.perfilId,
          updatedAt: iso(now),
        })
        .where(eq(envios.id, e.id)),
    ])
    return r.id
  })
}
