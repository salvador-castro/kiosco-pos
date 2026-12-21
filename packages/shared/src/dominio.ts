/** Domain enums shared by SQLite, Postgres and the UI. Keep in sync with the server Postgres enums (apps/web schema). */

export const CONDICIONES_IVA = ['monotributo', 'responsable_inscripto'] as const
export type CondicionIva = (typeof CONDICIONES_IVA)[number]

export const MEDIOS_PAGO = ['efectivo', 'debito', 'credito', 'qr_mp', 'transferencia'] as const
export type MedioPago = (typeof MEDIOS_PAGO)[number]

export const MEDIO_PAGO_LABEL: Record<MedioPago, string> = {
  efectivo: 'Efectivo',
  debito: 'Débito',
  credito: 'Crédito',
  qr_mp: 'QR Mercado Pago',
  transferencia: 'Transferencia',
}

export const TIPOS_MOVIMIENTO_STOCK = ['compra', 'venta', 'ajuste', 'anulacion', 'merma'] as const
export type TipoMovimientoStock = (typeof TIPOS_MOVIMIENTO_STOCK)[number]

/** Settings → Stock: what to do when a sale would leave stock below zero. */
export const POLITICAS_STOCK_NEGATIVO = ['permitir', 'avisar', 'bloquear'] as const
export type PoliticaStockNegativo = (typeof POLITICAS_STOCK_NEGATIVO)[number]
