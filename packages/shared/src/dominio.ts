/** Domain enums shared by SQLite, Postgres and the UI. Keep in sync with the server Postgres enums (apps/web schema). */

export const CONDICIONES_IVA = ['monotributo', 'responsable_inscripto', 'exento'] as const
export type CondicionIva = (typeof CONDICIONES_IVA)[number]

/**
 * `vale`: the customer signs an IOU and pays later (it's still a sale; see vales.ts).
 * `credito` stays for the data already stored, but the caja no longer offers it.
 */
export const MEDIOS_PAGO = [
  'efectivo',
  'debito',
  'credito',
  'qr_mp',
  'transferencia',
  'vale',
] as const
export type MedioPago = (typeof MEDIOS_PAGO)[number]

/**
 * Medios offered when charging a sale: no credit card in the kiosk (22/12); no QR
 * Mercado Pago (24/12, `qr_mp` stays in the enum only for data already stored).
 */
export const MEDIOS_COBRO_VENTA = [
  'efectivo',
  'debito',
  'transferencia',
  'vale',
] as const satisfies readonly MedioPago[]

export const MEDIO_PAGO_LABEL: Record<MedioPago, string> = {
  efectivo: 'Efectivo',
  debito: 'Débito',
  credito: 'Crédito',
  qr_mp: 'QR Mercado Pago',
  transferencia: 'Transferencia',
  vale: 'Vale',
}

/** `recepcion`: stock that came in an envío, entered when the sede receives it. */
export const TIPOS_MOVIMIENTO_STOCK = [
  'compra',
  'venta',
  'ajuste',
  'anulacion',
  'merma',
  'recepcion',
] as const
export type TipoMovimientoStock = (typeof TIPOS_MOVIMIENTO_STOCK)[number]

export const TIPO_MOVIMIENTO_STOCK_LABEL: Record<TipoMovimientoStock, string> = {
  compra: 'Compra',
  venta: 'Venta',
  ajuste: 'Ajuste',
  anulacion: 'Anulación',
  merma: 'Merma',
  recepcion: 'Envío recibido',
}

/** Stock sent to a sede (from a compra or by hand): it enters when the sede receives it. */
export const ESTADOS_ENVIO = ['pendiente', 'recibido', 'anulado'] as const
export type EstadoEnvio = (typeof ESTADOS_ENVIO)[number]

/** Settings → Stock: what to do when a sale would leave stock below zero. */
export const POLITICAS_STOCK_NEGATIVO = ['permitir', 'avisar', 'bloquear'] as const
export type PoliticaStockNegativo = (typeof POLITICAS_STOCK_NEGATIVO)[number]

/** Cash shift of one user in one caja. */
export const ESTADOS_TURNO = ['abierto', 'cerrado'] as const
export type EstadoTurno = (typeof ESTADOS_TURNO)[number]

export const ESTADOS_VENTA = ['completada', 'anulada'] as const
export type EstadoVenta = (typeof ESTADOS_VENTA)[number]

/** ARCA state of a sale ('no_fiscal' until Fase 3 invoices it). */
export const ESTADOS_FISCALES = ['no_fiscal', 'pendiente', 'autorizado', 'rechazado'] as const
export type EstadoFiscal = (typeof ESTADOS_FISCALES)[number]

/**
 * An ARCA voucher (server): `en_proceso` while its number is reserved and the request may
 * have reached ARCA (a retry first asks ARCA whether it was authorized).
 */
export const ESTADOS_COMPROBANTE = ['pendiente', 'en_proceso', 'autorizado', 'rechazado'] as const
export type EstadoComprobante = (typeof ESTADOS_COMPROBANTE)[number]
