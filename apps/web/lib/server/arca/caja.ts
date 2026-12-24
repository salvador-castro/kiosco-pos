/** What the caja asks for right after a sale: its invoice now, in the pull's format. */
import { and, eq, getTableColumns } from 'drizzle-orm'
import { comprobantes, ventas } from '../db/schema'
import type { DbLike } from '../db/tipo'
import type { Dispositivo } from '../panel/vincular'
import { serializar } from '../sync/pull'
import { crearComprobantesPendientes, procesarComprobante, type ClienteArca } from './facturacion'

/** The voucher as the cajas get it in the pull (same columns, same format). */
export const comprobanteParaCaja = (c: typeof comprobantes.$inferSelect) =>
  serializar('comprobantes', getTableColumns(comprobantes), c)

/**
 * Invoices one sale of this caja right away (the caja waits to print the invoice); for a
 * cancelled sale, its credit note. The sale must have been pushed already. Returns the
 * sale's vouchers as stored (invoice first; none when the sede doesn't invoice it).
 */
export async function facturarVenta(
  base: DbLike,
  cliente: ClienteArca,
  clave: Buffer,
  caja: Dispositivo,
  ventaId: string,
  ahora = new Date(),
) {
  const [v] = await base
    .select({ id: ventas.id })
    .from(ventas)
    .where(
      and(
        eq(ventas.id, ventaId),
        eq(ventas.comercioId, caja.comercioId),
        eq(ventas.cajaId, caja.cajaId),
      ),
    )
  if (!v) return []
  await crearComprobantesPendientes(base, caja.comercioId, [ventaId])
  const deLaVenta = () =>
    base
      .select()
      .from(comprobantes)
      .where(and(eq(comprobantes.comercioId, caja.comercioId), eq(comprobantes.ventaId, ventaId)))
  // The invoice first: a credit note is only requested once its invoice is authorized.
  for (const c of (await deLaVenta()).sort(
    (a, b) => Number(!!a.asociadoId) - Number(!!b.asociadoId),
  )) {
    if (c.estado === 'pendiente' || c.estado === 'en_proceso') {
      await procesarComprobante(base, cliente, clave, c.id, ahora)
      if (!c.asociadoId) await crearComprobantesPendientes(base, caja.comercioId, [ventaId])
    }
  }
  return (await deLaVenta()).sort((a, b) => Number(!!a.asociadoId) - Number(!!b.asociadoId))
}
