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

export const actualizacionPreciosSchema = z
  .object({
    /** 'precio': the sale price; 'costo': the cost (with a margin, the price follows it). */
    base: z.enum(['precio', 'costo']),
    /** Basis points: 1000 = +10%, -500 = −5%. */
    porcentajeBps: z
      .number()
      .int()
      .min(-9_000, 'Como mucho, una baja del 90%')
      .max(100_000, 'Como mucho, una suba del 1000%')
      .optional(),
    /** Or a fixed amount in cents (negative lowers). */
    monto: z.number().int().min(-1_000_000_00).max(1_000_000_00).optional(),
    categoriaId: z.uuid().nullish(),
    proveedorId: z.uuid().nullish(),
    busqueda: z.string().trim().max(100).optional(),
    /**
     * Where the new price goes (base 'precio'): the general price, or the own price of
     * some sedes. With the general one, the sedes' own prices are never changed silently:
     * 'mantener' leaves them, 'aplicar' applies the same change, 'quitar' removes them
     * (those sedes go back to the general price).
     */
    destino: z
      .discriminatedUnion('tipo', [
        z.object({
          tipo: z.literal('general'),
          preciosPropios: z.enum(['mantener', 'aplicar', 'quitar']).default('mantener'),
        }),
        z.object({ tipo: z.literal('sedes'), sedeIds: z.array(z.uuid()).min(1).max(200) }),
      ])
      .default({ tipo: 'general', preciosPropios: 'mantener' }),
    confirmar: z.boolean().default(false),
  })
  .refine((v) => (v.porcentajeBps ?? 0) !== 0 || (v.monto ?? 0) !== 0, {
    message: 'Elegí un porcentaje o un monto distinto de 0',
  })
  .refine((v) => v.porcentajeBps === undefined || v.monto === undefined, {
    message: 'Porcentaje o monto, no los dos',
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
  /** A sede without a row yet (it gets one with its own price). */
  insertar: boolean
  /** The sede's own price is removed (back to the general one). */
  quitar?: boolean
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
  const ajustar = (x: number) =>
    e.porcentajeBps !== undefined ? x + aplicarPorcentaje(x, e.porcentajeBps) : x + (e.monto ?? 0)
  const nuevo = (precio: number) => Math.max(redondear(ajustar(precio), r.paso, r.modo), 0)

  const cambios: CambioPrecio[] = []
  /** Products whose cost changed but whose price stays (no margin to follow). */
  let sinMargen = 0
  /** Own prices of a sede left as they were (general destination, 'mantener'). */
  let propiosSinTocar = 0
  const precioGeneral = new Map<string, number>()

  if (e.base === 'costo') {
    for (const p of lista) {
      if (p.costo === 0) continue
      const costo = Math.max(ajustar(p.costo), 0)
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
        insertar: false,
      })
    }
  } else if (e.destino.tipo === 'general') {
    for (const p of lista) {
      const precio = nuevo(p.precioVenta)
      precioGeneral.set(p.id, precio)
      if (precio === p.precioVenta) continue
      cambios.push({
        productoId: p.id,
        nombre: p.nombre,
        sedeId: null,
        sede: null,
        precioAnterior: p.precioVenta,
        precioNuevo: precio,
        costoAnterior: null,
        costoNuevo: null,
        insertar: false,
      })
    }
  }

  // Sedes' own prices: shown (and touched) explicitly, never silently.
  if (e.base === 'precio' && lista.length) {
    const sedeIds = e.destino.tipo === 'sedes' ? [...new Set(e.destino.sedeIds)] : null
    const sedesDestino = sedeIds
      ? await db
          .select({ id: sedes.id, nombre: sedes.nombre })
          .from(sedes)
          .where(
            and(
              eq(sedes.comercioId, actor.comercioId),
              inArray(sedes.id, sedeIds),
              isNull(sedes.deletedAt),
            ),
          )
      : []
    if (sedeIds && sedesDestino.length !== sedeIds.length) {
      throw new ApiError(400, 'referencia_invalida', 'Una de las sedes no existe')
    }
    const filas = await db
      .select({
        productoId: productoSede.productoId,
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
          sedeIds ? inArray(productoSede.sedeId, sedeIds) : isNotNull(productoSede.precioVenta),
        ),
      )
    if (sedeIds) {
      // Own price of each chosen sede = (its own price, or the general one) ± the change.
      for (const p of lista) {
        for (const sd of sedesDestino) {
          const f = filas.find((x) => x.productoId === p.id && x.sedeId === sd.id)
          const actual = f?.precio ?? p.precioVenta
          const precio = nuevo(actual)
          if (precio === actual) continue
          cambios.push({
            productoId: p.id,
            nombre: p.nombre,
            sedeId: sd.id,
            sede: sd.nombre,
            precioAnterior: actual,
            precioNuevo: precio,
            costoAnterior: null,
            costoNuevo: null,
            insertar: !f,
          })
        }
      }
    } else if (e.destino.tipo === 'general') {
      const nombres = new Map(lista.map((p) => [p.id, p.nombre]))
      for (const f of filas) {
        if (f.precio === null) continue
        if (e.destino.preciosPropios === 'mantener') {
          propiosSinTocar++
          continue
        }
        const precio = e.destino.preciosPropios === 'aplicar' ? nuevo(f.precio) : null
        if (precio === f.precio) continue
        cambios.push({
          productoId: f.productoId,
          nombre: nombres.get(f.productoId) ?? '',
          sedeId: f.sedeId,
          sede: f.sede,
          precioAnterior: f.precio,
          // Removed: the sede goes back to the (new) general price.
          precioNuevo: precio ?? precioGeneral.get(f.productoId) ?? f.precio,
          quitar: precio === null,
          costoAnterior: null,
          costoNuevo: null,
          insertar: false,
        })
      }
    }
  }

  const resumen = {
    productos: lista.length,
    cambios: cambios.length,
    sinMargen,
    propiosSinTocar,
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
      if (c.sedeId && c.insertar) {
        await tx.insert(productoSede).values({
          id: newId(),
          comercioId: actor.comercioId,
          productoId: c.productoId,
          sedeId: c.sedeId,
          precioVenta: c.precioNuevo,
        })
      } else if (c.sedeId) {
        await tx
          .update(productoSede)
          .set({ precioVenta: c.quitar ? null : c.precioNuevo })
          .where(
            and(
              eq(productoSede.comercioId, actor.comercioId),
              eq(productoSede.productoId, c.productoId),
              eq(productoSede.sedeId, c.sedeId),
              isNull(productoSede.deletedAt),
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
        porcentajeBps: e.porcentajeBps ?? null,
        monto: e.monto ?? null,
        destino: e.destino,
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
