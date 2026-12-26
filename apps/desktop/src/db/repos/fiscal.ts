/**
 * Invoices on the caja: the server requests them to ARCA; here we only know whether a sale
 * is invoiced, keep the copy that comes down, and remember which ones still need paper.
 */
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import type { Db } from '../proxy'
import { comprobantes, impresionesFiscales, sedes, vales, ventaPagos, ventas } from '../schema'
import { aplicarPull } from '../../sync/repo'
import { iso } from './comun'

export type ComprobanteLocal = typeof comprobantes.$inferSelect
export type ClaseFiscal = (typeof impresionesFiscales.$inferSelect)['clase']

/**
 * Subquery flag: the sale has at least one real non-cash payment. A vale is credit paid
 * another day (in cash/debit/transfer, with no voucher at collection), so it counts as cash
 * and never triggers an invoice; only debit/credit/transfer/QR… do.
 */
const tieneNoEfectivo = (v: typeof ventas) =>
  sql<number>`exists (select 1 from ${ventaPagos} where ${ventaPagos.ventaId} = ${v.id} and ${ventaPagos.medio} not in ('efectivo', 'vale'))`

/**
 * Whether the sale is invoiced: its sede invoices (as last synced) since before the sale,
 * AND it isn't a cash-only sale. Cash-only sales print a comanda and never go to ARCA.
 * A sale made before the switch, or with the sede not invoicing, keeps the plain ticket.
 */
export async function seFactura(db: Db, ventaId: string): Promise<boolean> {
  const r = await db
    .select({
      fecha: ventas.fecha,
      desde: sedes.facturacionDesde,
      noEfectivo: tieneNoEfectivo(ventas),
    })
    .from(ventas)
    .innerJoin(sedes, eq(sedes.id, ventas.sedeId))
    .where(eq(ventas.id, ventaId))
    .get()
  return !!r?.desde && new Date(r.fecha).getTime() >= new Date(r.desde).getTime() && !!r.noEfectivo
}

/** The sale's invoice and credit note as last known here (any state). */
export async function comprobantesDeVenta(db: Db, ventaId: string) {
  const filas = await db
    .select()
    .from(comprobantes)
    .where(and(eq(comprobantes.ventaId, ventaId), isNull(comprobantes.deletedAt)))
  return {
    factura: filas.find((c) => !c.asociadoId) ?? null,
    notaCredito: filas.find((c) => !!c.asociadoId) ?? null,
  }
}

/** Stores vouchers the server just returned (same format and rules as the pull). */
export async function guardarComprobantes(db: Db, filas: Record<string, unknown>[]) {
  if (filas.length) await aplicarPull(db, { comprobantes: filas })
}

/** The voucher couldn't be printed with the sale: offer it when it's authorized. */
export function encolarImpresion(db: Db, ventaId: string, clase: ClaseFiscal, ahora = new Date()) {
  return db
    .insert(impresionesFiscales)
    .values({ ventaId, clase, createdAt: iso(ahora) })
    .onConflictDoNothing()
}

/** Printed (or the cashier chose not to): it leaves the queue. */
export function marcarImpresa(db: Db, ventaId: string, clase: ClaseFiscal, ahora = new Date()) {
  return db
    .insert(impresionesFiscales)
    .values({ ventaId, clase, createdAt: iso(ahora), impresoEn: iso(ahora) })
    .onConflictDoUpdate({
      target: [impresionesFiscales.ventaId, impresionesFiscales.clase],
      set: { impresoEn: iso(ahora) },
    })
}

/** Queued vouchers already authorized (ready to print), oldest first. */
export async function impresionesListas(db: Db) {
  return db
    .select({
      ventaId: impresionesFiscales.ventaId,
      clase: impresionesFiscales.clase,
      numeroVenta: ventas.numero,
    })
    .from(impresionesFiscales)
    .innerJoin(ventas, eq(ventas.id, impresionesFiscales.ventaId))
    .innerJoin(
      comprobantes,
      and(
        eq(comprobantes.ventaId, impresionesFiscales.ventaId),
        eq(comprobantes.estado, 'autorizado'),
        sql`(${impresionesFiscales.clase} = 'nota_credito') = (${comprobantes.asociadoId} is not null)`,
      ),
    )
    .where(isNull(impresionesFiscales.impresoEn))
    .orderBy(asc(impresionesFiscales.createdAt))
}

/** How many queued vouchers are still waiting for ARCA (shown as info). */
export async function impresionesEnEspera(db: Db): Promise<number> {
  const r = await db
    .select({ n: sql<number>`count(*)` })
    .from(impresionesFiscales)
    .leftJoin(
      comprobantes,
      and(
        eq(comprobantes.ventaId, impresionesFiscales.ventaId),
        eq(comprobantes.estado, 'autorizado'),
        sql`(${impresionesFiscales.clase} = 'nota_credito') = (${comprobantes.asociadoId} is not null)`,
      ),
    )
    .where(and(isNull(impresionesFiscales.impresoEn), isNull(comprobantes.id)))
    .get()
  return r?.n ?? 0
}

/** The invoice a credit note cancels (for "Comprobante asociado" on paper). */
export async function comprobantePorId(db: Db, id: string) {
  return (
    (await db
      .select()
      .from(comprobantes)
      .where(and(eq(comprobantes.id, id), isNotNull(comprobantes.cae)))
      .get()) ?? null
  )
}

/** Recent sales of this caja with their invoice state (Facturas screen), newest first. */
export async function ventasConFactura(db: Db, cajaId: string, limite = 100) {
  const vs = await db
    .select({
      id: ventas.id,
      numero: ventas.numero,
      fecha: ventas.fecha,
      total: ventas.total,
      estado: ventas.estado,
      turnoId: ventas.turnoId,
      desde: sedes.facturacionDesde,
      tieneVale: sql<number>`exists (select 1 from ${vales} where ${vales.ventaId} = ${ventas.id})`,
      noEfectivo: tieneNoEfectivo(ventas),
    })
    .from(ventas)
    .innerJoin(sedes, eq(sedes.id, ventas.sedeId))
    .where(eq(ventas.cajaId, cajaId))
    .orderBy(sql`${ventas.numero} desc`)
    .limit(limite)
  if (!vs.length) return []
  const cs = await db
    .select()
    .from(comprobantes)
    .where(
      and(
        isNull(comprobantes.deletedAt),
        sql`${comprobantes.ventaId} in (${sql.join(
          vs.map((v) => sql`${v.id}`),
          sql`, `,
        )})`,
      ),
    )
  return vs.map((v) => ({
    id: v.id,
    numero: v.numero,
    fecha: v.fecha,
    total: v.total,
    estado: v.estado,
    turnoId: v.turnoId,
    tieneVale: !!v.tieneVale,
    seFactura:
      !!v.desde && new Date(v.fecha).getTime() >= new Date(v.desde).getTime() && !!v.noEfectivo,
    factura: cs.find((c) => c.ventaId === v.id && !c.asociadoId) ?? null,
    notaCredito: cs.find((c) => c.ventaId === v.id && !!c.asociadoId) ?? null,
  }))
}
export type VentaConFactura = Awaited<ReturnType<typeof ventasConFactura>>[number]
