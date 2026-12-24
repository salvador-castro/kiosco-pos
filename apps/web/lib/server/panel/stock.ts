/**
 * Purchases and envíos (panel). A purchase updates the product cost and creates one envío
 * per sede with what was assigned to it; the stock enters when a caja of that sede receives
 * the envío (push of `recepciones`). Every query is scoped by the session's comercio.
 */
import {
  margenDesdePrecio,
  newId,
  subtotalItem,
  type CompraDatos,
  type EnvioManual,
  type EstadoEnvio,
} from '@kiosco/shared'
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { ApiError } from '../auth'
import {
  compraItems,
  compras,
  comprasAnuladas,
  envioItems,
  envios,
  eventosPanel,
  historialPrecios,
  movimientosStock,
  perfiles,
  productos,
  proveedores,
  recepciones,
  sedes,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import type { Actor } from './sedes'

async function exigirProductos(db: DbLike, comercioId: string, ids: string[]) {
  const filas = await db
    .select({ id: productos.id, costo: productos.costo, precioVenta: productos.precioVenta })
    .from(productos)
    .where(
      and(
        eq(productos.comercioId, comercioId),
        isNull(productos.deletedAt),
        inArray(productos.id, ids),
      ),
    )
  if (filas.length !== new Set(ids).size) {
    throw new ApiError(400, 'producto_inexistente', 'Algún producto no existe')
  }
  return new Map(filas.map((f) => [f.id, f]))
}

async function exigirSedes(db: DbLike, comercioId: string, ids: string[]) {
  if (!ids.length) return
  const filas = await db
    .select({ id: sedes.id })
    .from(sedes)
    .where(and(eq(sedes.comercioId, comercioId), isNull(sedes.deletedAt), inArray(sedes.id, ids)))
  if (filas.length !== new Set(ids).size) {
    throw new ApiError(404, 'sede_inexistente', 'La sede no existe')
  }
}

/** Next "Envío N" of the comercio (inside the transaction that inserts it). */
async function siguienteNumeroEnvio(tx: DbLike, comercioId: string): Promise<number> {
  // Serializes concurrent envíos of the same comercio until the transaction ends.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'envios:' + comercioId}))`)
  const [r] = await tx
    .select({ n: sql<number>`coalesce(max(${envios.numero}), 0)::int` })
    .from(envios)
    .where(eq(envios.comercioId, comercioId))
  return (r?.n ?? 0) + 1
}

async function insertarEnvio(
  tx: DbLike,
  actor: Actor,
  d: {
    sedeId: string
    compraId: string | null
    notas: string | null
    items: { productoId: string; cantidad: number; costoUnitario: number | null }[]
  },
  ahora: Date,
): Promise<{ id: string; numero: number }> {
  const id = newId()
  const numero = await siguienteNumeroEnvio(tx, actor.comercioId)
  await tx.insert(envios).values({
    id,
    comercioId: actor.comercioId,
    sedeId: d.sedeId,
    numero,
    compraId: d.compraId,
    notas: d.notas,
    perfilId: actor.perfilId,
    createdAt: ahora,
    updatedAt: ahora,
  })
  await tx.insert(envioItems).values(
    d.items.map((i) => ({
      id: newId(),
      comercioId: actor.comercioId,
      sedeId: d.sedeId,
      envioId: id,
      productoId: i.productoId,
      cantidad: i.cantidad,
      costoUnitario: i.costoUnitario,
      createdAt: ahora,
    })),
  )
  await tx.insert(eventosPanel).values({
    tipo: 'envio_creado',
    comercioId: actor.comercioId,
    perfilId: actor.perfilId,
    detalle: { envioId: id, numero, sedeId: d.sedeId, compraId: d.compraId },
  })
  return { id, numero }
}

export async function registrarCompra(
  db: DbLike,
  actor: Actor,
  d: CompraDatos,
  ahora = new Date(),
): Promise<{ id: string; envios: number[] }> {
  const actuales = await exigirProductos(
    db,
    actor.comercioId,
    d.items.map((i) => i.productoId),
  )
  await exigirSedes(db, actor.comercioId, [
    ...new Set(d.items.flatMap((i) => i.reparto.map((r) => r.sedeId))),
  ])
  if (d.proveedorId) {
    const [p] = await db
      .select({ id: proveedores.id })
      .from(proveedores)
      .where(and(eq(proveedores.id, d.proveedorId), eq(proveedores.comercioId, actor.comercioId)))
    if (!p) throw new ApiError(404, 'proveedor_inexistente', 'El proveedor no existe')
  }

  return db.transaction(async (tx) => {
    let proveedorId = d.proveedorId
    if (!proveedorId && d.proveedorNuevo) {
      const [ya] = await tx
        .select({ id: proveedores.id })
        .from(proveedores)
        .where(
          and(
            eq(proveedores.comercioId, actor.comercioId),
            isNull(proveedores.deletedAt),
            sql`lower(${proveedores.nombre}) = lower(${d.proveedorNuevo})`,
          ),
        )
      proveedorId = ya?.id ?? newId()
      if (!ya) {
        await tx.insert(proveedores).values({
          id: proveedorId,
          comercioId: actor.comercioId,
          nombre: d.proveedorNuevo,
          createdAt: ahora,
          updatedAt: ahora,
        })
      }
    }

    const compraId = newId()
    const items = d.items.map((i) => ({
      ...i,
      subtotal: subtotalItem(i.cantidad, i.costoUnitario),
    }))
    await tx.insert(compras).values({
      id: compraId,
      comercioId: actor.comercioId,
      proveedorId,
      numeroComprobante: d.numeroComprobante,
      fecha: d.fecha,
      total: items.reduce((a, i) => a + i.subtotal, 0),
      perfilId: actor.perfilId,
      notas: d.notas,
      createdAt: ahora,
    })
    await tx.insert(compraItems).values(
      items.map((i) => ({
        id: newId(),
        comercioId: actor.comercioId,
        compraId,
        productoId: i.productoId,
        cantidad: i.cantidad,
        costoUnitario: i.costoUnitario,
        subtotal: i.subtotal,
      })),
    )

    // The purchase sets the product's cost (single cost per comercio); the price stays.
    for (const i of items) {
      const p = actuales.get(i.productoId)!
      if (p.costo === i.costoUnitario) continue
      await tx
        .update(productos)
        .set({
          costo: i.costoUnitario,
          margenBps: margenDesdePrecio(i.costoUnitario, p.precioVenta),
          updatedAt: ahora,
        })
        .where(and(eq(productos.id, i.productoId), eq(productos.comercioId, actor.comercioId)))
      await tx.insert(historialPrecios).values({
        id: newId(),
        comercioId: actor.comercioId,
        productoId: i.productoId,
        precioAnterior: p.precioVenta,
        precioNuevo: p.precioVenta,
        costoAnterior: p.costo,
        costoNuevo: i.costoUnitario,
        perfilId: actor.perfilId,
        motivo: 'compra',
        createdAt: ahora,
      })
    }

    const porSede = new Map<string, { productoId: string; cantidad: number; costo: number }[]>()
    for (const i of items) {
      for (const r of i.reparto) {
        if (r.cantidad <= 0) continue
        const lista = porSede.get(r.sedeId) ?? []
        lista.push({ productoId: i.productoId, cantidad: r.cantidad, costo: i.costoUnitario })
        porSede.set(r.sedeId, lista)
      }
    }
    const numeros: number[] = []
    for (const [sedeId, lista] of porSede) {
      const e = await insertarEnvio(
        tx as unknown as DbLike,
        actor,
        {
          sedeId,
          compraId,
          notas: null,
          items: lista.map((l) => ({
            productoId: l.productoId,
            cantidad: l.cantidad,
            costoUnitario: l.costo,
          })),
        },
        ahora,
      )
      numeros.push(e.numero)
    }
    await tx.insert(eventosPanel).values({
      tipo: 'compra_registrada',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { compraId, items: items.length, envios: numeros },
    })
    return { id: compraId, envios: numeros }
  })
}

export async function crearEnvioManual(
  db: DbLike,
  actor: Actor,
  d: EnvioManual,
  ahora = new Date(),
): Promise<{ id: string; numero: number }> {
  const actuales = await exigirProductos(
    db,
    actor.comercioId,
    d.items.map((i) => i.productoId),
  )
  await exigirSedes(db, actor.comercioId, [d.sedeId])
  return db.transaction((tx) =>
    insertarEnvio(
      tx as unknown as DbLike,
      actor,
      {
        sedeId: d.sedeId,
        compraId: null,
        notas: d.notas,
        items: d.items.map((i) => ({
          ...i,
          costoUnitario: actuales.get(i.productoId)?.costo ?? null,
        })),
      },
      ahora,
    ),
  )
}

/** Only a pending envío; its sede's cajas stop showing it after the next pull. */
export async function anularEnvio(db: DbLike, actor: Actor, envioId: string): Promise<void> {
  const r = await db
    .update(envios)
    .set({ estado: 'anulado' })
    .where(
      and(
        eq(envios.id, envioId),
        eq(envios.comercioId, actor.comercioId),
        eq(envios.estado, 'pendiente'),
      ),
    )
    .returning({ numero: envios.numero })
  if (!r.length) {
    throw new ApiError(409, 'envio_no_pendiente', 'Solo se anula un envío pendiente')
  }
  await db.insert(eventosPanel).values({
    tipo: 'envio_anulado',
    comercioId: actor.comercioId,
    perfilId: actor.perfilId,
    detalle: { envioId, numero: r[0]!.numero },
  })
}

export interface EnvioPanel {
  id: string
  numero: number
  sede: string
  estado: EstadoEnvio
  creadoEn: string
  recibidoEn: string | null
  recibidoPor: string | null
  compraId: string | null
  notas: string | null
  items: {
    productoId: string
    producto: string
    enviado: number
    /** Null until received. */
    recibido: number | null
  }[]
}

export async function listarEnvios(db: DbLike, comercioId: string): Promise<EnvioPanel[]> {
  const filas = await db
    .select({
      id: envios.id,
      numero: envios.numero,
      sede: sedes.nombre,
      estado: envios.estado,
      creadoEn: envios.createdAt,
      recibidoEn: envios.recibidoEn,
      recibidoPor: perfiles.nombre,
      compraId: envios.compraId,
      notas: envios.notas,
    })
    .from(envios)
    .innerJoin(sedes, and(eq(sedes.comercioId, comercioId), eq(sedes.id, envios.sedeId)))
    .leftJoin(
      perfiles,
      and(eq(perfiles.comercioId, comercioId), eq(perfiles.id, envios.recibidoPor)),
    )
    .where(eq(envios.comercioId, comercioId))
    .orderBy(desc(envios.numero))
    .limit(200)
  if (!filas.length) return []
  const ids = filas.map((f) => f.id)
  const items = await db
    .select({
      envioId: envioItems.envioId,
      productoId: envioItems.productoId,
      producto: productos.nombre,
      cantidad: envioItems.cantidad,
    })
    .from(envioItems)
    .innerJoin(
      productos,
      and(eq(productos.comercioId, comercioId), eq(productos.id, envioItems.productoId)),
    )
    .where(and(eq(envioItems.comercioId, comercioId), inArray(envioItems.envioId, ids)))
  const recibidos = await db
    .select({
      envioId: recepciones.envioId,
      productoId: movimientosStock.productoId,
      cantidad: sql<number>`sum(${movimientosStock.cantidad})::int`,
    })
    .from(recepciones)
    .innerJoin(
      movimientosStock,
      and(
        eq(movimientosStock.comercioId, comercioId),
        eq(movimientosStock.recepcionId, recepciones.id),
      ),
    )
    .where(and(eq(recepciones.comercioId, comercioId), inArray(recepciones.envioId, ids)))
    .groupBy(recepciones.envioId, movimientosStock.productoId)
  const rec = new Map(recibidos.map((r) => [`${r.envioId}:${r.productoId}`, r.cantidad]))
  return filas.map((f) => ({
    ...f,
    creadoEn: f.creadoEn.toISOString(),
    recibidoEn: f.recibidoEn?.toISOString() ?? null,
    items: items
      .filter((i) => i.envioId === f.id)
      .map((i) => ({
        productoId: i.productoId,
        producto: i.producto,
        enviado: i.cantidad,
        recibido: f.estado === 'recibido' ? (rec.get(`${f.id}:${i.productoId}`) ?? 0) : null,
      })),
  }))
}

/**
 * Voids a purchase: pending envíos are cancelled, and for each already-received envío a
 * negative `ajuste` movement reverses exactly what entered the sede (so the cajas see the
 * stock come back down on their next pull). The product cost is left as the purchase set it.
 */
export async function anularCompra(
  db: DbLike,
  actor: Actor,
  compraId: string,
  ahora = new Date(),
): Promise<void> {
  const [compra] = await db
    .select({ id: compras.id, numero: compras.numeroComprobante })
    .from(compras)
    .where(and(eq(compras.id, compraId), eq(compras.comercioId, actor.comercioId)))
  if (!compra) throw new ApiError(404, 'compra_inexistente', 'La compra no existe')
  const [yaAnulada] = await db
    .select({ id: comprasAnuladas.id })
    .from(comprasAnuladas)
    .where(
      and(eq(comprasAnuladas.comercioId, actor.comercioId), eq(comprasAnuladas.compraId, compraId)),
    )
  if (yaAnulada) throw new ApiError(409, 'compra_anulada', 'La compra ya está anulada')

  const envs = await db
    .select({ id: envios.id, sedeId: envios.sedeId, estado: envios.estado })
    .from(envios)
    .where(and(eq(envios.comercioId, actor.comercioId), eq(envios.compraId, compraId)))

  const motivo = `Anulación de compra${compra.numero ? ` ${compra.numero}` : ''}`

  await db.transaction(async (tx) => {
    for (const env of envs) {
      if (env.estado === 'anulado') continue
      if (env.estado === 'pendiente') {
        // Never received, so no stock to reverse: just stop it reaching the caja.
        await tx.update(envios).set({ estado: 'anulado' }).where(eq(envios.id, env.id))
        continue
      }
      // Received: subtract what actually entered (reception quantities, not what was sent).
      const [recep] = await tx
        .select({ id: recepciones.id })
        .from(recepciones)
        .where(and(eq(recepciones.comercioId, actor.comercioId), eq(recepciones.envioId, env.id)))
      if (!recep) continue
      const recibidos = await tx
        .select({
          productoId: movimientosStock.productoId,
          total: sql<number>`sum(${movimientosStock.cantidad})::int`,
        })
        .from(movimientosStock)
        .where(
          and(
            eq(movimientosStock.comercioId, actor.comercioId),
            eq(movimientosStock.recepcionId, recep.id),
            eq(movimientosStock.tipo, 'recepcion'),
          ),
        )
        .groupBy(movimientosStock.productoId)
      for (const r of recibidos) {
        if (!r.total || r.total <= 0) continue
        await tx.insert(movimientosStock).values({
          id: newId(),
          comercioId: actor.comercioId,
          productoId: r.productoId,
          sedeId: env.sedeId,
          tipo: 'ajuste',
          cantidad: -r.total,
          motivo,
          compraId,
          perfilId: actor.perfilId,
          createdAt: ahora,
        })
      }
    }
    await tx.insert(comprasAnuladas).values({
      id: newId(),
      comercioId: actor.comercioId,
      compraId,
      perfilId: actor.perfilId,
      motivo,
      createdAt: ahora,
    })
    await tx.insert(eventosPanel).values({
      tipo: 'compra_anulada',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { compraId, envios: envs.length },
    })
  })
}

/**
 * Corrects the stock of a product in a sede to `cantidadNueva` (thousandths) by appending an
 * `ajuste` movement with the difference. The cajas of the sede pull it on their next sync.
 */
export async function ajustarStock(
  db: DbLike,
  actor: Actor,
  d: { productoId: string; sedeId: string; cantidadNueva: number; motivo: string },
  ahora = new Date(),
): Promise<{ cantidadAnterior: number; cantidadNueva: number }> {
  const [prod] = await db
    .select({ id: productos.id })
    .from(productos)
    .where(
      and(
        eq(productos.comercioId, actor.comercioId),
        eq(productos.id, d.productoId),
        isNull(productos.deletedAt),
      ),
    )
  if (!prod) throw new ApiError(404, 'producto_inexistente', 'El producto no existe')
  const [sede] = await db
    .select({ id: sedes.id })
    .from(sedes)
    .where(
      and(eq(sedes.comercioId, actor.comercioId), eq(sedes.id, d.sedeId), isNull(sedes.deletedAt)),
    )
  if (!sede) throw new ApiError(404, 'sede_inexistente', 'La sede no existe')

  const [actual] = await db
    .select({ total: sql<number>`coalesce(sum(${movimientosStock.cantidad}), 0)::int` })
    .from(movimientosStock)
    .where(
      and(
        eq(movimientosStock.comercioId, actor.comercioId),
        eq(movimientosStock.productoId, d.productoId),
        eq(movimientosStock.sedeId, d.sedeId),
      ),
    )
  const cantidadAnterior = actual?.total ?? 0
  const delta = d.cantidadNueva - cantidadAnterior
  if (delta === 0) {
    throw new ApiError(409, 'sin_cambios', 'El stock ya es ese valor')
  }
  await db.insert(movimientosStock).values({
    id: newId(),
    comercioId: actor.comercioId,
    productoId: d.productoId,
    sedeId: d.sedeId,
    tipo: 'ajuste',
    cantidad: delta,
    motivo: d.motivo,
    perfilId: actor.perfilId,
    createdAt: ahora,
  })
  return { cantidadAnterior, cantidadNueva: d.cantidadNueva }
}

export interface CompraPanel {
  id: string
  fecha: string
  proveedor: string | null
  numeroComprobante: string | null
  total: number
  items: number
  anulada: boolean
}

export async function listarCompras(db: DbLike, comercioId: string): Promise<CompraPanel[]> {
  return db
    .select({
      id: compras.id,
      fecha: compras.fecha,
      proveedor: proveedores.nombre,
      numeroComprobante: compras.numeroComprobante,
      total: compras.total,
      items: sql<number>`(select count(*)::int from compra_items ci where ci.compra_id = "compras"."id")`,
      anulada: sql<boolean>`exists (select 1 from compras_anuladas ca where ca.compra_id = "compras"."id")`,
    })
    .from(compras)
    .leftJoin(
      proveedores,
      and(eq(proveedores.comercioId, comercioId), eq(proveedores.id, compras.proveedorId)),
    )
    .where(eq(compras.comercioId, comercioId))
    .orderBy(desc(compras.fecha), desc(compras.createdAt))
    .limit(100)
}
