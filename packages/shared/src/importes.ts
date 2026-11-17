/**
 * Parsing of money / percentage input typed by users (Argentine format) into integers.
 * Cents and basis points are the only representations stored anywhere.
 */
import type { Centavos, PuntosBasicos } from './money'

/**
 * Normalizes "1.234,50" / "1234,5" / "1234.50" / "$ 1.234" into "1234.50"-style text.
 * "," is the decimal separator; "." is a thousands separator unless the input has no ","
 * and the "." is followed by 1–2 digits (people do type "1234.50").
 */
function normalizarDecimal(input: string): string | null {
  const s = input
    .trim()
    .replace(/^\$\s*/, '')
    .replace(/\s/g, '')
  if (s === '') return null
  if (s.includes(',')) {
    if (!/^\d{1,3}(\.\d{3})*(,\d*)?$|^\d+(,\d*)?$/.test(s)) return null
    return s.replace(/\./g, '').replace(',', '.')
  }
  if (/^\d+\.\d{1,2}$/.test(s)) return s
  if (/^\d{1,3}(\.\d{3})+$|^\d+$/.test(s)) return s.replace(/\./g, '')
  return null
}

function aEnteroEscalado(input: string, decimales: number): number | null {
  const n = normalizarDecimal(input)
  if (n === null) return null
  const [ent = '0', dec = ''] = n.split('.')
  if (dec.length > decimales) return null
  const valor = Number(ent) * 10 ** decimales + Number(dec.padEnd(decimales, '0') || '0')
  return Number.isSafeInteger(valor) ? valor : null
}

/** "1.234,50" → 123450 cents. Null if invalid or negative. Max 2 decimals. */
export function parsePesos(input: string): Centavos | null {
  return aEnteroEscalado(input, 2)
}

/** 123450 → "1234,50" (for editable inputs; use formatARS for display). */
export function formatPesosInput(monto: Centavos): string {
  const sign = monto < 0 ? '-' : ''
  const abs = Math.abs(monto)
  const dec = abs % 100
  return `${sign}${Math.trunc(abs / 100)}${dec ? `,${String(dec).padStart(2, '0')}` : ''}`
}

/** "35,5" → 3550 basis points. Null if invalid. Max 2 decimals. */
export function parsePorcentaje(input: string): PuntosBasicos | null {
  return aEnteroEscalado(input.replace(/%\s*$/, ''), 2)
}

/** 3550 → "35,5" (for editable inputs). */
export function formatPorcentajeInput(bps: PuntosBasicos): string {
  const sign = bps < 0 ? '-' : ''
  const abs = Math.abs(bps)
  const dec = abs % 100
  const decTxt = dec ? `,${String(dec).padStart(2, '0').replace(/0$/, '')}` : ''
  return `${sign}${Math.trunc(abs / 100)}${decTxt}`
}
