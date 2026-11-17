import { describe, expect, it } from 'vitest'
import { formatCantidad, parseCantidad, subtotalItem } from './cantidad'

describe('subtotalItem', () => {
  it('unidades: 2 × $1.500 = $3.000', () => {
    expect(subtotalItem(2_000, 150_000)).toBe(300_000)
  })
  it('peso: 0,250 kg × $12.345,67/kg redondea al centavo', () => {
    // 250 × 1_234_567 / 1000 = 308_641.75 → 308_642
    expect(subtotalItem(250, 1_234_567)).toBe(308_642)
  })
  it('negativo (devolución) redondea simétrico', () => {
    expect(subtotalItem(-250, 1_234_567)).toBe(-308_642)
  })
})

describe('parseCantidad', () => {
  it.each([
    ['3', 'unidad', 3_000],
    ['0,250', 'kg', 250],
    ['1.5', 'kg', 1_500],
    ['2', 'kg', 2_000],
  ] as const)('%s (%s) → %d', (input, unidad, esperado) => {
    expect(parseCantidad(input, unidad)).toBe(esperado)
  })
  it.each([
    ['1,5', 'unidad'],
    ['0', 'unidad'],
    ['0,0001', 'kg'],
    ['-1', 'kg'],
    ['abc', 'kg'],
    ['', 'unidad'],
  ] as const)('rechaza %s (%s)', (input, unidad) => {
    expect(parseCantidad(input, unidad)).toBeNull()
  })
})

describe('formatCantidad', () => {
  it('formatea unidades y kg', () => {
    expect(formatCantidad(3_000, 'unidad')).toBe('3')
    expect(formatCantidad(250, 'kg')).toBe('0,250 kg')
    expect(formatCantidad(1_500, 'kg')).toBe('1,500 kg')
  })
})
