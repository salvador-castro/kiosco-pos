/**
 * Panel → Productos → one product: its general values and its values per sede (enabled,
 * own price, own minimum stock). Written straight to Postgres; the cajas get it in their
 * next pull (the panel's write is newer, so it wins over older caja edits).
 */
import { ALICUOTAS_IVA_BPS, newId } from '@kiosco/shared'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { ApiError } from '../auth'
import {
  categorias,
  eventosPanel,
  historialPrecios,
  productoCodigos,
  productos,
  productoSede,
  proveedores,
  sedes,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import { redondeo } from './precios'
import type { Actor } from './sedes'

const centavos = z.number().int().min(0).max(1_000_000_000_00)
const cantidad = z.number().int().min(0).max(1_000_000_000)

export const productoEdicionSchema = z.object({
  nombre: z.string().trim().min(1, 'Falta el nombre').max(200),
  categoriaId: z.uuid().nullable(),
  proveedorId: z.uuid().nullable(),
  costo: centavos,
  margenBps: z.number().int().min(-10_000).max(1_000_000).nullable(),
  precioVenta: centavos,
  alicuotaIvaBps: z
    .number()
    .int()
    .refine((v) => (ALICUOTAS_IVA_BPS as readonly number[]).includes(v), 'Alícuota inválida'),
  stockMinimo: cantidad,
  controlaStock: z.boolean(),
  activo: z.boolean(),
  /** Marks a product created by an encargado as reviewed (dueño/admin). */
  revisado: z.boolean().optional(),
  sedes: z
    .array(
      z.object({
        sedeId: z.uuid(),
        habilitado: z.boolean(),
        precioVenta: centavos.nullable(),
        stockMinimo: cantidad.nullable(),
      }),
    )
    .max(200),
})
export type ProductoEdicion = z.infer<typeof productoEdicionSchema>

export async function detalleProducto(db: DbLike, comercioId: string, id: string) {
  const [p] = await db
    .select()
    .from(productos)
    .where(
      and(eq(productos.comercioId, comercioId), eq(productos.id, id), isNull(productos.deletedAt)),
    )
  if (!p) throw new ApiError(404, 'producto_inexistente', 'El producto no existe')
  const [codigos, filasSede, todasSedes, cats, provs, r] = await Promise.all([
    db
      .select({ codigo: productoCodigos.codigo })
      .from(productoCodigos)
      .where(
        and(
          eq(productoCodigos.comercioId, comercioId),
          eq(productoCodigos.productoId, id),
          isNull(productoCodigos.deletedAt),
        ),
      ),
    db
      .select()
      .from(productoSede)
      .where(
        and(
          eq(productoSede.comercioId, comercioId),
          eq(productoSede.productoId, id),
          isNull(productoSede.deletedAt),
        ),
      ),
    db
      .select({ id: sedes.id, nombre: sedes.nombre })
      .from(sedes)
      .where(and(eq(sedes.comercioId, comercioId), isNull(sedes.deletedAt)))
      .orderBy(asc(sedes.nombre)),
    db
      .select({ id: categorias.id, nombre: categorias.nombre })
      .from(categorias)
      .where(and(eq(categorias.comercioId, comercioId), isNull(categorias.deletedAt)))
      .orderBy(asc(categorias.nombre)),
    db
      .select({ id: proveedores.id, nombre: proveedores.nombre })
      .from(proveedores)
      .where(and(eq(proveedores.comercioId, comercioId), isNull(proveedores.deletedAt)))
      .orderBy(asc(proveedores.nombre)),
    redondeo(db, comercioId),
  ])
  return {
    producto: {
      id: p.id,
      nombre: p.nombre,
      categoriaId: p.categoriaId,
      proveedorId: p.proveedorId,
      unidadVenta: p.unidadVenta,
      costo: p.costo,
      margenBps: p.margenBps,
      precioVenta: p.precioVenta,
      alicuotaIvaBps: p.alicuotaIvaBps,
      stockMinimo: p.stockMinimo,
      controlaStock: p.controlaStock,
      activo: p.activo,
      revisionPendiente: p.revisionPendiente,
      codigos: codigos.map((c) => c.codigo),
    },
    sedes: todasSedes.map((s) => {
      const f = filasSede.find((x) => x.sedeId === s.id)
      return {
        sedeId: s.id,
        nombre: s.nombre,
        habilitado: f?.habilitado ?? true,
        precioVenta: f?.precioVenta ?? null,
        stockMinimo: f?.stockMinimo ?? null,
      }
    }),
    categorias: cats,
    proveedores: provs,
    /** The comercio's rounding, for a price computed from the margin. */
    redondeo: r,
  }
}

export async function editarProducto(
  db: DbLike,
  actor: Actor,
  id: string,
  d: ProductoEdicion,
  ahora = new Date(),
) {
  await db.transaction(async (tx) => {
    const [p] = await tx
      .select()
      .from(productos)
      .where(
        and(
          eq(productos.comercioId, actor.comercioId),
          eq(productos.id, id),
          isNull(productos.deletedAt),
        ),
      )
      .for('update')
    if (!p) throw new ApiError(404, 'producto_inexistente', 'El producto no existe')
    for (const [ref, tabla, nombre] of [
      [d.categoriaId, categorias, 'La categoría'],
      [d.proveedorId, proveedores, 'El proveedor'],
    ] as const) {
      if (!ref) continue
      const [x] = await tx
        .select({ id: tabla.id })
        .from(tabla)
        .where(
          and(eq(tabla.comercioId, actor.comercioId), eq(tabla.id, ref), isNull(tabla.deletedAt)),
        )
      if (!x) throw new ApiError(400, 'referencia_invalida', `${nombre} no existe`)
    }
    const sedesValidas = new Set(
      (
        await tx
          .select({ id: sedes.id })
          .from(sedes)
          .where(and(eq(sedes.comercioId, actor.comercioId), isNull(sedes.deletedAt)))
      ).map((s) => s.id),
    )
    const historial: (typeof historialPrecios.$inferInsert)[] = []
    const { sedes: porSede, revisado, ...general } = d
    const marcarRevisado = !!revisado && p.revisionPendiente
    await tx
      .update(productos)
      .set({ ...general, ...(marcarRevisado ? { revisionPendiente: false } : {}) })
      .where(and(eq(productos.comercioId, actor.comercioId), eq(productos.id, id)))
    if (general.precioVenta !== p.precioVenta || general.costo !== p.costo) {
      historial.push({
        id: newId(),
        comercioId: actor.comercioId,
        productoId: id,
        sedeId: null,
        precioAnterior: p.precioVenta,
        precioNuevo: general.precioVenta,
        costoAnterior: p.costo,
        costoNuevo: general.costo,
        perfilId: actor.perfilId,
        motivo: 'panel',
        createdAt: ahora,
      })
    }

    const actuales = await tx
      .select()
      .from(productoSede)
      .where(
        and(
          eq(productoSede.comercioId, actor.comercioId),
          eq(productoSede.productoId, id),
          isNull(productoSede.deletedAt),
        ),
      )
    for (const s of porSede) {
      if (!sedesValidas.has(s.sedeId)) {
        throw new ApiError(400, 'referencia_invalida', 'Una de las sedes no existe')
      }
      const f = actuales.find((x) => x.sedeId === s.sedeId)
      const valores = {
        habilitado: s.habilitado,
        precioVenta: s.precioVenta,
        stockMinimo: s.stockMinimo,
      }
      if (f) {
        if (
          f.habilitado === s.habilitado &&
          f.precioVenta === s.precioVenta &&
          f.stockMinimo === s.stockMinimo
        ) {
          continue
        }
        await tx
          .update(productoSede)
          .set(valores)
          .where(and(eq(productoSede.comercioId, actor.comercioId), eq(productoSede.id, f.id)))
      } else {
        // No row = general values: only write when the sede differs.
        if (s.habilitado && s.precioVenta === null && s.stockMinimo === null) continue
        await tx.insert(productoSede).values({
          id: newId(),
          comercioId: actor.comercioId,
          productoId: id,
          sedeId: s.sedeId,
          ...valores,
        })
      }
      const antes = f?.precioVenta ?? null
      if (antes !== s.precioVenta) {
        historial.push({
          id: newId(),
          comercioId: actor.comercioId,
          productoId: id,
          sedeId: s.sedeId,
          precioAnterior: antes ?? general.precioVenta,
          precioNuevo: s.precioVenta ?? general.precioVenta,
          perfilId: actor.perfilId,
          motivo: 'panel',
          createdAt: ahora,
        })
      }
    }
    if (historial.length) await tx.insert(historialPrecios).values(historial)
    await tx.insert(eventosPanel).values({
      tipo: 'producto_editado',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { productoId: id, nombre: d.nombre, ...(marcarRevisado ? { revisado: true } : {}) },
    })
  })
}
