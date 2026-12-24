/**
 * Panel → Productos → Actualizar precios: raise (or lower) by a percentage the price of
 * the products that match a filter, or their cost (the price follows the margin). Preview
 * first; the confirmation writes everything in one transaction, with its price history
 * under one batch id, and the cajas get it in their next pull.
 */
import {
  aplicarPorcentaje,
  newId,
  precioDesdeMargen,
  redondear,
  type ModoRedondeo,
} from '@kiosco/shared'
import { and, asc, eq, ilike, inArray, isNotNull, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { ApiError } from '../auth'
import {
  categorias,
  config,
  eventosPanel,
  historialPrecios,
  productos,
  productoSede,
  sedes,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import type { Actor } from './sedes'

export const actualizacionPreciosSchema = z.object({
  /** 'precio': the sale price; 'costo': the cost (with a margin, the price follows it). */
  base: z.enum(['precio', 'costo']),
  /** Basis points: 1000 = +10%, -500 = −5%. */
  porcentajeBps: z
    .number()
    .int()
    .min(-9_000, 'Como mucho, una baja del 90%')
    .max(100_000, 'Como mucho, una suba del 1000%')
    .refine((v) => v !== 0, 'Elegí un porcentaje distinto de 0'),
  categoriaId: z.uuid().nullish(),
  proveedorId: z.uuid().nullish(),
  busqueda: z.string().trim().max(100).optional(),
  /** Also the sedes' own prices (only with base 'precio'). */
  preciosDeSede: z.boolean().default(true),
  confirmar: z.boolean().default(false),
})
export type ActualizacionPrecios = z.input<typeof actualizacionPreciosSchema>

interface CambioPrecio {
  productoId: string
  nombre: string
  sedeId: string | null
  sede: string | null
  precioAnterior: number
  precioNuevo: number
  costoAnterior: number | null
  costoNuevo: number | null
}

/** The comercio's price rounding (the same the cajas use when they compute a price). */
export async function redondeo(
  db: DbLike,
  comercioId: string,
): Promise<{ paso: number; modo: ModoRedondeo }> {
  const filas = await db
    .select({ clave: config.clave, valor: config.valor })
    .from(config)
    .where(
      and(
        eq(config.comercioId, comercioId),
        inArray(config.clave, ['redondeo_paso', 'redondeo_modo']),
      ),
    )
  const v = Object.fromEntries(filas.map((f) => [f.clave, f.valor]))
  const paso = typeof v.redondeo_paso === 'number' && v.redondeo_paso >= 0 ? v.redondeo_paso : 0
  const modo =
    (['arriba', 'cercano', 'abajo'] as const).find((m) => m === v.redondeo_modo) ?? 'arriba'
  return { paso, modo }
}

export async function actualizarPrecios(db: DbLike, actor: Actor, entrada: ActualizacionPrecios) {
  const e = actualizacionPreciosSchema.parse(entrada)
  const b = e.busqueda?.replace(/[\\%_]/g, (c) => `\\${c}`)
  const filtro = and(
    eq(productos.comercioId, actor.comercioId),
    isNull(productos.deletedAt),
    e.categoriaId ? eq(productos.categoriaId, e.categoriaId) : undefined,
    e.proveedorId ? eq(productos.proveedorId, e.proveedorId) : undefined,
    b ? ilike(productos.nombre, `%${b}%`) : undefined,
  )
  const lista = await db
    .select({
      id: productos.id,
      nombre: productos.nombre,
      costo: productos.costo,
      margenBps: productos.margenBps,
      precioVenta: productos.precioVenta,
    })
    .from(productos)
    .where(filtro)
    .orderBy(asc(productos.nombre))
  const r = await redondeo(db, actor.comercioId)
  const nuevo = (monto: number) =>
    Math.max(redondear(monto + aplicarPorcentaje(monto, e.porcentajeBps), r.paso, r.modo), 0)

  const cambios: CambioPrecio[] = []
  /** Products whose cost changed but whose price stays (no margin to follow). */
  let sinMargen = 0
  for (const p of lista) {
    if (e.base === 'precio') {
      const precio = nuevo(p.precioVenta)
      if (precio !== p.precioVenta) {
        cambios.push({
          productoId: p.id,
          nombre: p.nombre,
          sedeId: null,
          sede: null,
          precioAnterior: p.precioVenta,
          precioNuevo: precio,
          costoAnterior: null,
          costoNuevo: null,
        })
      }
    } else {
      if (p.costo === 0) continue
      const costo = Math.max(p.costo + aplicarPorcentaje(p.costo, e.porcentajeBps), 0)
      const precio = p.margenBps === null ? p.precioVenta : precioDesdeMargen(costo, p.margenBps, r)
      if (p.margenBps === null) sinMargen++
      cambios.push({
        productoId: p.id,
        nombre: p.nombre,
        sedeId: null,
        sede: null,
        precioAnterior: p.precioVenta,
        precioNuevo: precio,
        costoAnterior: p.costo,
        costoNuevo: costo,
      })
    }
  }

  // Own prices of each sede (they don't follow the general one).
  if (e.base === 'precio' && e.preciosDeSede && lista.length) {
    const propios = await db
      .select({
        productoId: productoSede.productoId,
        nombre: productos.nombre,
        sedeId: productoSede.sedeId,
        sede: sedes.nombre,
        precio: productoSede.precioVenta,
      })
      .from(productoSede)
      .innerJoin(
        productos,
        and(
          eq(productos.comercioId, productoSede.comercioId),
          eq(productos.id, productoSede.productoId),
        ),
      )
      .innerJoin(
        sedes,
        and(eq(sedes.comercioId, productoSede.comercioId), eq(sedes.id, productoSede.sedeId)),
      )
      .where(
        and(
          filtro,
          eq(productoSede.comercioId, actor.comercioId),
          isNull(productoSede.deletedAt),
          isNotNull(productoSede.precioVenta),
        ),
      )
    for (const p of propios) {
      if (p.precio === null) continue
      const precio = nuevo(p.precio)
      if (precio === p.precio) continue
      cambios.push({
        productoId: p.productoId,
        nombre: p.nombre,
        sedeId: p.sedeId,
        sede: p.sede,
        precioAnterior: p.precio,
        precioNuevo: precio,
        costoAnterior: null,
        costoNuevo: null,
      })
    }
  }

  const resumen = {
    productos: lista.length,
    cambios: cambios.length,
    sinMargen,
    redondeo: r,
    muestra: cambios.slice(0, 300),
    aplicado: false,
    loteId: null as string | null,
  }
  if (!e.confirmar || !cambios.length) return resumen
  if (cambios.length > 20_000) {
    throw new ApiError(
      400,
      'demasiados',
      'Son demasiados productos: filtrá por categoría o proveedor',
    )
  }

  const loteId = newId()
  const ahora = new Date()
  await db.transaction(async (tx) => {
    for (const c of cambios) {
      if (c.sedeId) {
        await tx
          .update(productoSede)
          .set({ precioVenta: c.precioNuevo })
          .where(
            and(
              eq(productoSede.comercioId, actor.comercioId),
              eq(productoSede.productoId, c.productoId),
              eq(productoSede.sedeId, c.sedeId),
            ),
          )
      } else {
        await tx
          .update(productos)
          .set({
            precioVenta: c.precioNuevo,
            ...(c.costoNuevo !== null ? { costo: c.costoNuevo } : {}),
          })
          .where(and(eq(productos.comercioId, actor.comercioId), eq(productos.id, c.productoId)))
      }
    }
    for (let i = 0; i < cambios.length; i += 500) {
      await tx.insert(historialPrecios).values(
        cambios.slice(i, i + 500).map((c) => ({
          id: newId(),
          comercioId: actor.comercioId,
          productoId: c.productoId,
          sedeId: c.sedeId,
          precioAnterior: c.precioAnterior,
          precioNuevo: c.precioNuevo,
          costoAnterior: c.costoAnterior,
          costoNuevo: c.costoNuevo,
          perfilId: actor.perfilId,
          motivo: 'actualizacion_masiva',
          loteId,
          createdAt: ahora,
        })),
      )
    }
    await tx.insert(eventosPanel).values({
      tipo: 'precios_actualizados',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: {
        loteId,
        base: e.base,
        porcentajeBps: e.porcentajeBps,
        filtro: { categoriaId: e.categoriaId, proveedorId: e.proveedorId, busqueda: e.busqueda },
        cambios: cambios.length,
      },
    })
  })
  return { ...resumen, aplicado: true, loteId }
}

/** Categories of the comercio (filter of the price update). */
export async function listarCategorias(db: DbLike, comercioId: string) {
  return db
    .select({ id: categorias.id, nombre: categorias.nombre })
    .from(categorias)
    .where(and(eq(categorias.comercioId, comercioId), isNull(categorias.deletedAt)))
    .orderBy(asc(categorias.nombre))
}
