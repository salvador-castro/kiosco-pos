/**
 * Panel → Reportes: sales of the comercio over a range of days (Argentina time), by day,
 * sede, payment method and product. Only completed sales count; cancelled ones are shown
 * apart. Everything scoped by the session's comercio.
 */
import { and, count, countDistinct, desc, eq, sql, type AnyColumn, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { ApiError } from '../auth'
import { productos as productosT, sedes, ventaItems, ventaPagos, ventas } from '../db/schema'
import type { DbLike } from '../db/tipo'

const ZONA = 'America/Argentina/Buenos_Aires'
const MAX_DIAS = 366

export const filtroReporteSchema = z.object({
  desde: z.iso.date(),
  hasta: z.iso.date(),
  sedeId: z.uuid().optional(),
})
export type FiltroReporte = z.infer<typeof filtroReporteSchema>

const n = (v: unknown) => Number(v ?? 0)

export async function reporteVentas(
  db: DbLike,
  comercioId: string,
  f: FiltroReporte,
  { verCostos = false } = {},
) {
  const dias = (Date.parse(f.hasta) - Date.parse(f.desde)) / 86_400_000
  if (!(dias >= 0))
    throw new ApiError(400, 'rango_invalido', 'La fecha "hasta" es anterior a "desde"')
  if (dias >= MAX_DIAS)
    throw new ApiError(400, 'rango_invalido', 'El rango puede ser de hasta un año')

  // Sales of the comercio in [desde 00:00, hasta+1 00:00) Argentina time, optionally one sede.
  const enRango = and(
    eq(ventas.comercioId, comercioId),
    sql`${ventas.fecha} >= (${f.desde}::date)::timestamp at time zone ${ZONA}`,
    sql`${ventas.fecha} < (${f.hasta}::date + 1)::timestamp at time zone ${ZONA}`,
    f.sedeId ? eq(ventas.sedeId, f.sedeId) : undefined,
  )
  const completadas = and(enRango, eq(ventas.estado, 'completada'))
  const suma = (c: SQL | AnyColumn) => sql<string>`coalesce(sum(${c}), 0)`

  const [resumen] = await db
    .select({
      ventas: sql<string>`count(*) filter (where ${ventas.estado} = 'completada')`,
      total: sql<string>`coalesce(sum(${ventas.total}) filter (where ${ventas.estado} = 'completada'), 0)`,
      descuentos: sql<string>`coalesce(sum(${ventas.descuento}) filter (where ${ventas.estado} = 'completada'), 0)`,
      anuladas: sql<string>`count(*) filter (where ${ventas.estado} = 'anulada')`,
      totalAnuladas: sql<string>`coalesce(sum(${ventas.total}) filter (where ${ventas.estado} = 'anulada'), 0)`,
    })
    .from(ventas)
    .where(enRango)

  const dia = sql<string>`to_char((${ventas.fecha} at time zone ${sql.raw(`'${ZONA}'`)})::date, 'YYYY-MM-DD')`
  const porDia = await db
    .select({ dia, ventas: count(), total: suma(ventas.total) })
    .from(ventas)
    .where(completadas)
    .groupBy(dia)
    .orderBy(dia)

  const porSede = await db
    .select({ id: sedes.id, nombre: sedes.nombre, ventas: count(), total: suma(ventas.total) })
    .from(ventas)
    .innerJoin(sedes, and(eq(sedes.comercioId, ventas.comercioId), eq(sedes.id, ventas.sedeId)))
    .where(completadas)
    .groupBy(sedes.id, sedes.nombre)
    .orderBy(desc(suma(ventas.total)), sedes.nombre)

  // What each method covered of the sale (the change given back isn't income).
  const porMedio = await db
    .select({
      medio: ventaPagos.medio,
      ventas: countDistinct(ventaPagos.ventaId),
      total: suma(ventaPagos.monto),
    })
    .from(ventaPagos)
    .innerJoin(
      ventas,
      and(eq(ventas.comercioId, ventaPagos.comercioId), eq(ventas.id, ventaPagos.ventaId)),
    )
    .where(and(completadas, eq(ventaPagos.comercioId, comercioId)))
    .groupBy(ventaPagos.medio)
    .orderBy(desc(suma(ventaPagos.monto)))

  // Item totals are before the sale-level discount. The cost is today's (an estimate).
  const clave = sql`coalesce(${ventaItems.productoId}::text, ${ventaItems.descripcion})`
  const productos = await db
    .select({
      productoId: sql<string | null>`max(${ventaItems.productoId}::text)`,
      descripcion: sql<string>`max(${ventaItems.descripcion})`,
      unidad: sql<string>`max(${ventaItems.unidadVenta}::text)`,
      cantidad: suma(ventaItems.cantidad),
      total: suma(ventaItems.subtotal),
      costo: verCostos
        ? sql<string>`coalesce(sum(round(${ventaItems.cantidad}::numeric * coalesce(${productosT.costo}, 0) / 1000)), 0)`
        : sql<null>`null`,
    })
    .from(ventaItems)
    .innerJoin(
      ventas,
      and(eq(ventas.comercioId, ventaItems.comercioId), eq(ventas.id, ventaItems.ventaId)),
    )
    .leftJoin(
      productosT,
      and(
        eq(productosT.comercioId, ventaItems.comercioId),
        eq(productosT.id, ventaItems.productoId),
      ),
    )
    .where(and(completadas, eq(ventaItems.comercioId, comercioId)))
    .groupBy(clave)
    .orderBy(desc(suma(ventaItems.subtotal)))
    .limit(50)

  const r: Partial<NonNullable<typeof resumen>> = resumen ?? {}
  const cantidadVentas = n(r.ventas)
  const total = n(r.total)
  return {
    desde: f.desde,
    hasta: f.hasta,
    resumen: {
      ventas: cantidadVentas,
      total,
      descuentos: n(r.descuentos),
      ticketPromedio: cantidadVentas ? Math.round(total / cantidadVentas) : 0,
      anuladas: n(r.anuladas),
      totalAnuladas: n(r.totalAnuladas),
    },
    porDia: porDia.map((d) => ({ dia: String(d.dia), ventas: n(d.ventas), total: n(d.total) })),
    porSede: porSede.map((s) => ({
      id: String(s.id),
      nombre: String(s.nombre),
      ventas: n(s.ventas),
      total: n(s.total),
    })),
    porMedio: porMedio.map((m) => ({ medio: m.medio, ventas: n(m.ventas), total: n(m.total) })),
    productos: productos.map((p) => ({
      productoId: p.productoId,
      descripcion: String(p.descripcion),
      unidad: String(p.unidad) as 'unidad' | 'kg',
      cantidad: n(p.cantidad),
      total: n(p.total),
      costo: verCostos ? n(p.costo) : null,
    })),
  }
}
export type ReporteVentas = Awaited<ReturnType<typeof reporteVentas>>
