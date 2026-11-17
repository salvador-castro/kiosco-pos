/**
 * Scale labels: EAN-13 with an in-store prefix (20–29) that embeds a product code (PLU)
 * and either the weight or the price. Layout:
 *
 *   PP  LLLLL  VVVVV  D      (largoPlu = 5)
 *   PP  LLLL   VVVVVV D      (largoPlu = 4)
 *
 * PP = prefix, L = PLU (matches one of the product's barcodes), V = value, D = check digit.
 * Disabled by default: the format depends on the scale and it's configured per comercio.
 */
import type { Milesimas } from './cantidad'
import { gtinValido } from './catalogo'
import type { Centavos } from './money'

export interface ConfigBalanza {
  habilitada: boolean
  /** Two-digit prefixes that identify scale labels. */
  prefijos: string[]
  largoPlu: 4 | 5
  /** What the value field holds: weight in grams, or the price. */
  tipo: 'peso' | 'precio'
  /** Decimals of the price field (0 = whole pesos, 2 = cents). Ignored for `peso`. */
  decimalesPrecio: 0 | 1 | 2
}

export const CONFIG_BALANZA_DEFAULT: ConfigBalanza = {
  habilitada: false,
  prefijos: ['20', '21', '22', '23', '24', '25', '26', '27', '28', '29'],
  largoPlu: 5,
  tipo: 'peso',
  decimalesPrecio: 0,
}

export type LecturaBalanza =
  | { plu: string; tipo: 'peso'; cantidad: Milesimas }
  | { plu: string; tipo: 'precio'; precio: Centavos }

/**
 * Returns the parsed label, or null when the code isn't a scale label under `cfg`
 * (disabled, other prefix, wrong length or check digit): then it's a normal barcode.
 */
export function leerEtiquetaBalanza(codigo: string, cfg: ConfigBalanza): LecturaBalanza | null {
  if (!cfg.habilitada || !/^\d{13}$/.test(codigo)) return null
  if (!cfg.prefijos.includes(codigo.slice(0, 2))) return null
  if (gtinValido(codigo) !== true) return null
  const plu = codigo.slice(2, 2 + cfg.largoPlu)
  const valor = Number(codigo.slice(2 + cfg.largoPlu, 12))
  if (valor <= 0) return null
  if (cfg.tipo === 'peso') return { plu, tipo: 'peso', cantidad: valor } // grams = thousandths of kg
  return { plu, tipo: 'precio', precio: valor * 10 ** (2 - cfg.decimalesPrecio) }
}

/**
 * Quantity (thousandths of kg) for a price label: the label price divided by the price per
 * kg. Rounded to the gram, so the line subtotal can differ from the label by at most a
 * few cents.
 */
export function cantidadDesdePrecio(precioEtiqueta: Centavos, precioKg: Centavos): Milesimas {
  if (precioKg <= 0) throw new RangeError('Precio por kg inválido')
  return Math.max(1, Math.round((precioEtiqueta * 1000) / precioKg))
}

/** PLU lookup candidates: as printed and without leading zeros ("01234" → "1234"). */
export function candidatosPlu(plu: string): string[] {
  const sinCeros = plu.replace(/^0+/, '')
  return sinCeros && sinCeros !== plu ? [plu, sinCeros] : [plu]
}
