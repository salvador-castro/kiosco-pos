/**
 * Panel → Reportes: sales of the comercio over a range of days (Argentina time), by day,
 * sede, payment method and product. Only completed sales count; cancelled ones are shown
 * apart. Everything scoped by the session's comercio.
 */
import type { FacturaExportada, TipoComprobante } from '@kiosco/shared'
import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  gte,
  isNull,
  lte,
  sql,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm'
import { z } from 'zod'
import { ApiError } from '../auth'
import {
  comprobantes,
  perfiles,
  productos as productosT,
  sedes,
  ventaItems,
  ventaPagos,
  ventas,
} from '../db/schema'
import type { DbLike } from '../db/tipo'

const ZONA = 'America/Argentina/Buenos_Aires'
const MAX_DIAS = 366

export const AGRUPACIONES = ['hora', 'dia', 'mes', 'anio'] as const
export type Agrupacion = (typeof AGRUPACIONES)[number]
/** to_char format per grouping (local time already applied). */
const FORMATO_PERIODO: Record<Agrupacion, string> = {
  hora: 'YYYY-MM-DD"T"HH24:00',
  dia: 'YYYY-MM-DD',
  mes: 'YYYY-MM',
  anio: 'YYYY',
}

export const filtroReporteSchema = z.object({
  desde: z.iso.date(),
  hasta: z.iso.date(),
  sedeId: z.uuid().optional(),
  perfilId: z.uuid().optional(),
  agrupacion: z.enum(AGRUPACIONES).default('dia'),
})
export type FiltroReporte = z.infer<typeof filtroReporteSchema>

export const filtroFacturasSchema = z.object({ desde: z.iso.date(), hasta: z.iso.date() })
export type FiltroFacturas = z.infer<typeof filtroFacturasSchema>

/**
 * Authorized vouchers (facturas and credit notes with CAE) of the comercio issued between
 * `desde` and `hasta` (inclusive, by the voucher's ARCA date), for the accountant's export.
 */
export async function facturasEmitidas(
  db: DbLike,
  comercioId: string,
  f: FiltroFacturas,
): Promise<FacturaExportada[]> {
  const filas = await db
    .select({
      fecha: comprobantes.fecha,
      tipo: comprobantes.tipo,
      puntoVenta: comprobantes.puntoVenta,
      numero: comprobantes.numero,
      cae: comprobantes.cae,
      caeVencimiento: comprobantes.caeVencimiento,
      neto: comprobantes.neto,
      iva: comprobantes.iva,
      total: comprobantes.total,
    })
    .from(comprobantes)
    .where(
      and(
        eq(comprobantes.comercioId, comercioId),
        eq(comprobantes.estado, 'autorizado'),
        gte(comprobantes.fecha, f.desde),
        lte(comprobantes.fecha, f.hasta),
      ),
    )
    .orderBy(asc(comprobantes.fecha), asc(comprobantes.puntoVenta), asc(comprobantes.numero))
  // An authorized voucher always has fecha, numero and CAE (schema checks guarantee it).
  return filas.map((r) => ({
    fecha: r.fecha ?? '',
    tipo: r.tipo as TipoComprobante,
    puntoVenta: r.puntoVenta,
    numero: r.numero ?? 0,
    cae: r.cae ?? '',
    caeVencimiento: r.caeVencimiento,
    neto: n(r.neto),
    iva: n(r.iva),
    total: n(r.total),
  }))
}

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
    f.perfilId ? eq(ventas.perfilId, f.perfilId) : undefined,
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

  // Time series bucketed by the chosen grouping (hour/day/month/year), Argentina time.
  // Zone and format inlined (not bound params) so the SELECT and GROUP BY expressions are
  // textually identical — Postgres won't group by a param-built expression otherwise. The
  // format comes from the enum (AGRUPACIONES), never from user input.
  const periodo = sql<string>`to_char(${ventas.fecha} at time zone ${sql.raw(`'${ZONA}'`)}, ${sql.raw(`'${FORMATO_PERIODO[f.agrupacion]}'`)})`
  const porPeriodo = await db
    .select({ periodo, ventas: count(), total: suma(ventas.total) })
    .from(ventas)
    .where(completadas)
    .groupBy(periodo)
    .orderBy(periodo)

  const porVendedor = await db
    .select({
      id: perfiles.id,
      nombre: perfiles.nombre,
      ventas: count(),
      total: suma(ventas.total),
    })
    .from(ventas)
    .innerJoin(
      perfiles,
      and(eq(perfiles.comercioId, ventas.comercioId), eq(perfiles.id, ventas.perfilId)),
    )
    .where(completadas)
    .groupBy(perfiles.id, perfiles.nombre)
    .orderBy(desc(suma(ventas.total)), perfiles.nombre)

  // Sellers of the comercio, to populate the filter (not only those with sales in range).
  const vendedores = await db
    .select({ id: perfiles.id, nombre: perfiles.nombre })
    .from(perfiles)
    .where(and(eq(perfiles.comercioId, comercioId), isNull(perfiles.deletedAt)))
    .orderBy(perfiles.nombre)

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
    agrupacion: f.agrupacion,
    resumen: {
      ventas: cantidadVentas,
      total,
      descuentos: n(r.descuentos),
      ticketPromedio: cantidadVentas ? Math.round(total / cantidadVentas) : 0,
      anuladas: n(r.anuladas),
      totalAnuladas: n(r.totalAnuladas),
    },
    porPeriodo: porPeriodo.map((d) => ({
      periodo: String(d.periodo),
      ventas: n(d.ventas),
      total: n(d.total),
    })),
    porVendedor: porVendedor.map((v) => ({
      id: String(v.id),
      nombre: String(v.nombre),
      ventas: n(v.ventas),
      total: n(v.total),
    })),
    vendedores: vendedores.map((v) => ({ id: String(v.id), nombre: String(v.nombre) })),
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
