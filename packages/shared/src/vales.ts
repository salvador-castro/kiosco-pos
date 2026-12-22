/**
 * Vales (22/12): the customer takes the goods, signs a paper IOU and pays later. It IS a
 * sale (the part not paid goes to the `vale` medio); paying it later is not a new sale,
 * it's money coming into the shift (`cobros_vale`), in one or more payments.
 */
import type { MedioPago } from './dominio'
import type { Centavos } from './money'

/** Medios to pay a vale with (not another vale). */
export const MEDIOS_COBRO_VALE = [
  'efectivo',
  'debito',
  'qr_mp',
  'transferencia',
] as const satisfies readonly MedioPago[]
export type MedioCobroVale = (typeof MEDIOS_COBRO_VALE)[number]

/** What is still owed. Never negative (two cajas offline could both charge it). */
export const pendienteVale = (monto: Centavos, cobrado: Centavos): Centavos =>
  Math.max(0, monto - cobrado)

/** Error message (UI, Spanish) or null. */
export function validarCobroVale(monto: Centavos, pendiente: Centavos): string | null {
  if (!Number.isSafeInteger(monto) || monto <= 0) return 'Ingresá un monto mayor a cero'
  if (pendiente <= 0) return 'El vale ya está pagado'
  if (monto > pendiente) return 'El monto supera lo que falta pagar del vale'
  return null
}
