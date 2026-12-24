/**
 * Stock from the panel: every sede side by side, so the dueño (who buys for all of them)
 * sees what is missing where. Stock per sede = SUM(movimientos_stock.cantidad), the same
 * the cajas compute; the minimum is the sede's own one or the general one.
 */
import { and, asc, eq, ilike, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { movimientosStock, productoSede, productos, proveedores, sedes } from '../db/schema'
import type { DbLike } from '../db/tipo'

export const filtroExistenciasSchema = z.object({
  busqueda: z.string().trim().max(100).default(''),
  proveedorId: z.uuid().nullish(),
  soloFaltantes: z.boolean().default(false),
})
export type FiltroExistencias = z.input<typeof filtroExistenciasSchema>

export interface StockEnSede {
  sedeId: string
  /** Thousandths. */
  stock: number
  /** Thousandths; 0 = no minimum. */
  minimo: number
  /** At or under a minimum above 0. */
  faltante: boolean
}

export interface ProductoExistencias {
  id: string
  nombre: string
  proveedor: string | null
  unidadVenta: 'unidad' | 'kg'
  /** Only the sedes where it is enabled. */
  sedes: StockEnSede[]
}

/** Most products shown without "solo faltantes" (search to narrow it). */
const LIMITE = 500

export async function existencias(db: DbLike, comercioId: string, filtro: FiltroExistencias = {}) {
  const f = filtroExistenciasSchema.parse(filtro)
  const listaSedes = await db
    .select({ id: sedes.id, nombre: sedes.nombre })
    .from(sedes)
    .where(and(eq(sedes.comercioId, comercioId), isNull(sedes.deletedAt)))
    .orderBy(asc(sedes.nombre))

  const lista = await db
    .select({
      id: productos.id,
      nombre: productos.nombre,
      proveedor: proveedores.nombre,
      unidadVenta: productos.unidadVenta,
      stockMinimo: productos.stockMinimo,
    })
    .from(productos)
    .leftJoin(
      proveedores,
      and(eq(proveedores.comercioId, comercioId), eq(proveedores.id, productos.proveedorId)),
    )
    .where(
      and(
        eq(productos.comercioId, comercioId),
        isNull(productos.deletedAt),
        eq(productos.activo, true),
        eq(productos.controlaStock, true),
        f.proveedorId ? eq(productos.proveedorId, f.proveedorId) : undefined,
        f.busqueda ? ilike(productos.nombre, `%${f.busqueda}%`) : undefined,
      ),
    )
    .orderBy(asc(productos.nombre))

  const stock = await db
    .select({
      productoId: movimientosStock.productoId,
      sedeId: movimientosStock.sedeId,
      stock: sql<number>`coalesce(sum(${movimientosStock.cantidad}), 0)::integer`.mapWith(Number),
    })
    .from(movimientosStock)
    .where(eq(movimientosStock.comercioId, comercioId))
    .groupBy(movimientosStock.productoId, movimientosStock.sedeId)
  const propios = await db
    .select({
      productoId: productoSede.productoId,
      sedeId: productoSede.sedeId,
      habilitado: productoSede.habilitado,
      stockMinimo: productoSede.stockMinimo,
    })
    .from(productoSede)
    .where(and(eq(productoSede.comercioId, comercioId), isNull(productoSede.deletedAt)))

  const clave = (p: string, s: string) => `${p}:${s}`
  const stockDe = new Map(stock.map((x) => [clave(x.productoId, x.sedeId), x.stock]))
  const propioDe = new Map(propios.map((x) => [clave(x.productoId, x.sedeId), x]))

  const filas: ProductoExistencias[] = []
  let faltantes = 0
  for (const p of lista) {
    const enSedes: StockEnSede[] = []
    for (const s of listaSedes) {
      const propio = propioDe.get(clave(p.id, s.id))
      if (propio && !propio.habilitado) continue
      const actual = stockDe.get(clave(p.id, s.id)) ?? 0
      const minimo = propio?.stockMinimo ?? p.stockMinimo
      enSedes.push({
        sedeId: s.id,
        stock: actual,
        minimo,
        faltante: minimo > 0 && actual <= minimo,
      })
    }
    const falta = enSedes.some((x) => x.faltante)
    if (falta) faltantes++
    if (f.soloFaltantes && !falta) continue
    filas.push({
      id: p.id,
      nombre: p.nombre,
      proveedor: p.proveedor,
      unidadVenta: p.unidadVenta,
      sedes: enSedes,
    })
  }
  return {
    sedes: listaSedes,
    productos: f.soloFaltantes ? filas : filas.slice(0, LIMITE),
    total: filas.length,
    faltantes,
    limite: LIMITE,
  }
}
