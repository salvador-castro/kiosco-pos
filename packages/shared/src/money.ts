/**
 * All money amounts are integer cents across every layer
 * (bigint in Postgres, INTEGER in SQLite, number in TS).
 * Decimal conversion happens only when building ARCA requests (see toArcaImporte).
 */
export type Centavos = number

/** Margins/percentages are integer basis points: 1% = 100, 35.5% = 3550. */
export type PuntosBasicos = number

export type ModoRedondeo = 'arriba' | 'cercano' | 'abajo'

/** Rounding steps offered in settings, in cents (none, $10, $50, $100). */
export const PASOS_REDONDEO = [0, 1_000, 5_000, 10_000] as const satisfies readonly Centavos[]

export function assertCentavos(value: number, label = 'importe'): asserts value is Centavos {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} debe ser un entero en centavos (recibido: ${value})`)
  }
}

/** Integer division rounding half away from zero. */
function divRound(numerator: number, denominator: number): number {
  const q = Math.trunc(numerator / denominator)
  const r = numerator - q * denominator
  if (Math.abs(r) * 2 >= Math.abs(denominator)) {
    return q + Math.sign(numerator) * Math.sign(denominator)
  }
  return q
}

export function redondear(
  monto: Centavos,
  paso: Centavos,
  modo: ModoRedondeo = 'arriba',
): Centavos {
  assertCentavos(monto)
  assertCentavos(paso, 'paso')
  if (paso <= 0) return monto
  const resto = ((monto % paso) + paso) % paso
  if (resto === 0) return monto
  const base = monto - resto
  switch (modo) {
    case 'abajo':
      return base
    case 'arriba':
      return base + paso
    case 'cercano':
      return resto * 2 >= paso ? base + paso : base
  }
}

export interface OpcionesPrecio {
  paso?: Centavos
  modo?: ModoRedondeo
}

/** precio = costo × (1 + margen), then rounded to the configured step. */
export function precioDesdeMargen(
  costo: Centavos,
  margen: PuntosBasicos,
  { paso = 0, modo = 'arriba' }: OpcionesPrecio = {},
): Centavos {
  assertCentavos(costo, 'costo')
  assertCentavos(margen, 'margen')
  const bruto = divRound(costo * (10_000 + margen), 10_000)
  return redondear(bruto, paso, modo)
}

/** Inverse of precioDesdeMargen: margin in basis points over cost. Null when cost is 0. */
export function margenDesdePrecio(costo: Centavos, precio: Centavos): PuntosBasicos | null {
  assertCentavos(costo, 'costo')
  assertCentavos(precio, 'precio')
  if (costo === 0) return null
  return divRound((precio - costo) * 10_000, costo)
}

/** Applies a percentage (basis points) to an amount, rounding half away from zero. */
export function aplicarPorcentaje(monto: Centavos, porcentaje: PuntosBasicos): Centavos {
  assertCentavos(monto)
  assertCentavos(porcentaje, 'porcentaje')
  return divRound(monto * porcentaje, 10_000)
}

/** Decimal string with 2 places for ARCA WSFEv1 amounts. Only use when building ARCA requests. */
export function toArcaImporte(monto: Centavos): string {
  assertCentavos(monto)
  const sign = monto < 0 ? '-' : ''
  const abs = Math.abs(monto)
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

const formatter = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  minimumFractionDigits: 2,
})

/** Display-only formatting for the UI. */
export function formatARS(monto: Centavos): string {
  return formatter.format(monto / 100)
}
