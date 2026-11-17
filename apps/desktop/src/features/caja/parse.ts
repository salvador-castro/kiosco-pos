import { parsePesos } from '@kiosco/shared'

/** Price input for F9: positive amount in Argentine format. */
export const parsePrecio = (t: string) => {
  const v = parsePesos(t)
  return v && v > 0
    ? { ok: true as const, valor: v }
    : { ok: false as const, error: 'Importe inválido (ej.: 1.234,50)' }
}
