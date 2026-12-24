import { describe, expect, it } from 'vitest'
import { MEDIOS_COBRO_VENTA } from './dominio'
import { MEDIOS_COBRO_VALE, pendienteVale, validarCobroVale } from './vales'

describe('vales', () => {
  it('la caja ya no ofrece crédito; un vale no se paga con otro vale', () => {
    expect(MEDIOS_COBRO_VENTA).not.toContain('credito')
    expect(MEDIOS_COBRO_VENTA).not.toContain('qr_mp')
    expect(MEDIOS_COBRO_VENTA).toContain('vale')
    expect(MEDIOS_COBRO_VALE).not.toContain('vale')
  })
  it('pendiente: nunca negativo', () => {
    expect(pendienteVale(1000, 400)).toBe(600)
    expect(pendienteVale(1000, 1200)).toBe(0)
  })
  it('cobro: mayor a cero y hasta lo pendiente', () => {
    expect(validarCobroVale(600, 600)).toBeNull()
    expect(validarCobroVale(0, 600)).toMatch(/mayor a cero/)
    expect(validarCobroVale(601, 600)).toMatch(/supera/)
    expect(validarCobroVale(10, 0)).toMatch(/pagado/)
  })
})
