import { describe, expect, it } from 'vitest'
import { digitoVerificadorCuit, formatCuit, normalizarCuit, validarCuit } from './cuit'

describe('validarCuit', () => {
  it.each(['20111111112', '20-11111111-2', '30-71234567-1', '27 28033514 8', '23000000000'])(
    'acepta %s',
    (cuit) => expect(validarCuit(cuit)).toBeNull(),
  )

  it('rechaza largo o caracteres inválidos', () => {
    expect(validarCuit('2011111111')).toMatch(/11 números/)
    expect(validarCuit('201111111123')).toMatch(/11 números/)
    expect(validarCuit('2011111111a')).toMatch(/11 números/)
    expect(validarCuit('')).toMatch(/11 números/)
  })

  it('rechaza prefijos inexistentes', () => {
    expect(validarCuit('10111111112')).toMatch(/tipo válido/)
  })

  it('rechaza dígito verificador incorrecto', () => {
    expect(validarCuit('20111111113')).toMatch(/verificador/)
    expect(validarCuit('30712345670')).toMatch(/verificador/)
  })

  it('resto 1 (dv = 10) no tiene dígito válido', () => {
    // 20-00000001-?: 2·5 + 1·2 = 12 → 12 mod 11 = 1 → dv 10
    expect(digitoVerificadorCuit('2000000001')).toBeNull()
    for (let d = 0; d <= 9; d++) expect(validarCuit(`2000000001${d}`)).not.toBeNull()
  })

  it('resto 0 → dígito 0', () => {
    expect(digitoVerificadorCuit('2300000000')).toBe(0)
  })
})

describe('formato', () => {
  it('normaliza y formatea', () => {
    expect(normalizarCuit('20-11111111-2')).toBe('20111111112')
    expect(normalizarCuit(' 20.11111111.2 ')).toBe('20111111112')
    expect(formatCuit('20111111112')).toBe('20-11111111-2')
    expect(formatCuit('123')).toBe('123')
  })
})
