/**
 * CUIT/CUIL validation (ARCA): 11 digits, a known type prefix and a mod-11 check digit.
 */

const PESOS_CUIT = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2] as const

/** Personas humanas (20, 23, 24, 25, 26, 27) y jurídicas (30, 33, 34). */
export const PREFIJOS_CUIT = ['20', '23', '24', '25', '26', '27', '30', '33', '34'] as const

/** Strips the usual separators (`20-11111111-2`, spaces, dots). Does not validate. */
export function normalizarCuit(cuit: string): string {
  return cuit.replace(/[\s.-]/g, '')
}

/** Expected check digit for the first 10 digits, or null if the CUIT can't exist (resto 1). */
export function digitoVerificadorCuit(base10: string): number | null {
  const suma = PESOS_CUIT.reduce((acc, peso, i) => acc + peso * Number(base10[i]), 0)
  const dv = 11 - (suma % 11)
  if (dv === 11) return 0
  if (dv === 10) return null
  return dv
}

/** Returns an error message (Spanish, for the UI) or null if the CUIT is valid. */
export function validarCuit(cuit: string): string | null {
  const c = normalizarCuit(cuit)
  if (!/^\d{11}$/.test(c)) return 'El CUIT debe tener 11 números'
  if (!(PREFIJOS_CUIT as readonly string[]).includes(c.slice(0, 2))) {
    return 'El CUIT no tiene un tipo válido (20, 23, 24, 27, 30, 33, 34…)'
  }
  if (digitoVerificadorCuit(c.slice(0, 10)) !== Number(c[10])) {
    return 'El dígito verificador del CUIT no es correcto'
  }
  return null
}

/** `20111111112` → `20-11111111-2` (for display). */
export function formatCuit(cuit: string): string {
  const c = normalizarCuit(cuit)
  return c.length === 11 ? `${c.slice(0, 2)}-${c.slice(2, 10)}-${c.slice(10)}` : cuit
}
