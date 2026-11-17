import { assertCentavos, type Centavos } from './money'

/**
 * Quantities are integer thousandths across every layer: 1 unit = 1000, 1 kg = 1000 (grams).
 * Products sold per kg accept decimal input at the register ("0,250" → 250).
 */
export type Milesimas = number

export const UNIDADES_VENTA = ['unidad', 'kg'] as const
export type UnidadVenta = (typeof UNIDADES_VENTA)[number]

export const UNA_UNIDAD: Milesimas = 1000

export function assertMilesimas(value: number, label = 'cantidad'): asserts value is Milesimas {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} debe ser un entero en milésimas (recibido: ${value})`)
  }
}

/** subtotal = round(cantidad × precio_unitario / 1000), half away from zero, in cents. */
export function subtotalItem(cantidad: Milesimas, precioUnitario: Centavos): Centavos {
  assertMilesimas(cantidad)
  assertCentavos(precioUnitario, 'precio unitario')
  const producto = cantidad * precioUnitario
  if (!Number.isSafeInteger(producto)) throw new RangeError('Subtotal fuera de rango')
  const q = Math.trunc(producto / 1000)
  const r = producto - q * 1000
  return Math.abs(r) * 2 >= 1000 ? q + Math.sign(producto) : q
}

/**
 * Parses user input into thousandths. Accepts "," or "." as decimal separator.
 * `unidad` products only accept whole numbers; `kg` accepts up to 3 decimals.
 * Returns null when the input is invalid or not positive.
 */
export function parseCantidad(input: string, unidad: UnidadVenta): Milesimas | null {
  const s = input.trim().replace(',', '.')
  const re = unidad === 'kg' ? /^\d{1,6}(\.\d{1,3})?$/ : /^\d{1,6}$/
  if (!re.test(s)) return null
  const [ent = '0', dec = ''] = s.split('.')
  const valor = Number(ent) * 1000 + Number(dec.padEnd(3, '0'))
  return valor > 0 ? valor : null
}

/** Display: "2" for units, "0,250 kg" for weight. */
export function formatCantidad(cantidad: Milesimas, unidad: UnidadVenta): string {
  if (unidad === 'unidad' && cantidad % 1000 === 0) return String(cantidad / 1000)
  const sign = cantidad < 0 ? '-' : ''
  const abs = Math.abs(cantidad)
  const txt = `${sign}${Math.trunc(abs / 1000)},${String(abs % 1000).padStart(3, '0')}`
  return unidad === 'kg' ? `${txt} kg` : txt
}
