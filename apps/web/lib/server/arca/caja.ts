/** What the caja asks for right after a sale: its invoice now, in the pull's format. */
import { and, eq, getTableColumns, isNull } from 'drizzle-orm'
import { comprobantes, ventas } from '../db/schema'
import type { DbLike } from '../db/tipo'
import type { Dispositivo } from '../panel/vincular'
import { serializar } from '../sync/pull'
import { crearComprobantesPendientes, procesarComprobante, type ClienteArca } from './facturacion'

/** The voucher as the cajas get it in the pull (same columns, same format). */
export const comprobanteParaCaja = (c: typeof comprobantes.$inferSelect) =>
  serializar('comprobantes', getTableColumns(comprobantes), c)

/**
 * Invoices one sale of this caja right away (the caja waits to print the invoice). The
 * sale must have been pushed already. Returns its invoice as stored, or null when the sede
 * doesn't invoice (yet) or the sale isn't on the server.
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
  if (!v) return null
  await crearComprobantesPendientes(base, caja.comercioId, [ventaId])
  const [c] = await base
    .select()
    .from(comprobantes)
    .where(
      and(
        eq(comprobantes.comercioId, caja.comercioId),
        eq(comprobantes.ventaId, ventaId),
        isNull(comprobantes.asociadoId),
      ),
    )
  if (!c) return null
  const r = await procesarComprobante(base, cliente, clave, c.id, ahora)
  return r ?? c
}
