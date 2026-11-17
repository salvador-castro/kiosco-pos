import { describe, expect, it } from 'vitest'
import {
  aplicarPorcentaje,
  formatARS,
  margenDesdePrecio,
  precioDesdeMargen,
  redondear,
  toArcaImporte,
} from './money'

describe('redondear', () => {
  it('redondea hacia arriba al paso', () => {
    expect(redondear(123_456, 1_000)).toBe(124_000)
    expect(redondear(124_000, 1_000)).toBe(124_000)
  })
  it('modo cercano y abajo', () => {
    expect(redondear(102_499, 5_000, 'cercano')).toBe(100_000)
    expect(redondear(102_500, 5_000, 'cercano')).toBe(105_000)
    expect(redondear(109_999, 10_000, 'abajo')).toBe(100_000)
  })
  it('paso 0 no redondea', () => {
    expect(redondear(123, 0)).toBe(123)
  })
  it('rechaza importes no enteros', () => {
    expect(() => redondear(10.5, 100)).toThrow(RangeError)
  })
})

describe('precio y margen', () => {
  it('precio = costo × (1 + margen)', () => {
    // $1000 + 35% = $1350
    expect(precioDesdeMargen(100_000, 3_500)).toBe(135_000)
  })
  it('aplica redondeo configurable', () => {
    // $1000 + 33,33% = $1333,30 → a $50 hacia arriba = $1350
    expect(precioDesdeMargen(100_000, 3_333, { paso: 5_000 })).toBe(135_000)
    expect(precioDesdeMargen(100_000, 3_333, { paso: 1_000, modo: 'cercano' })).toBe(133_000)
  })
  it('margen desde precio', () => {
    expect(margenDesdePrecio(100_000, 135_000)).toBe(3_500)
    expect(margenDesdePrecio(0, 100)).toBeNull()
  })
  it('aplicarPorcentaje redondea al centavo', () => {
    expect(aplicarPorcentaje(999, 1_050)).toBe(105) // 104,895 → 105
  })
})

describe('conversiones', () => {
  it('toArcaImporte usa 2 decimales con punto', () => {
    expect(toArcaImporte(123_405)).toBe('1234.05')
    expect(toArcaImporte(7)).toBe('0.07')
    expect(toArcaImporte(-1_000)).toBe('-10.00')
  })
  it('formatARS formatea en es-AR', () => {
    expect(formatARS(123_450)).toMatch(/1\.234,50/)
  })
})
