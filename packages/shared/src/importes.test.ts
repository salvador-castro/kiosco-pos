import { describe, expect, it } from 'vitest'
import { formatPesosInput, formatPorcentajeInput, parsePesos, parsePorcentaje } from './importes'

describe('parsePesos', () => {
  it.each([
    ['0', 0],
    ['1234', 123_400],
    ['1234,5', 123_450],
    ['1234,50', 123_450],
    ['1.234,50', 123_450],
    ['1.234', 123_400],
    ['12.345.678', 1_234_567_800],
    ['1234.50', 123_450],
    ['1234.5', 123_450],
    ['$ 1.234,50', 123_450],
    [' 80 ', 8_000],
    ['80,', 8_000],
  ])('%s → %i', (txt, cents) => expect(parsePesos(txt)).toBe(cents))

  it.each(['', 'abc', '-5', '1,234,5', '1.23.4', '1234,567', '12.34.56', '1.2345'])(
    'rechaza %s',
    (txt) => expect(parsePesos(txt)).toBeNull(),
  )

  it('ida y vuelta con formatPesosInput', () => {
    for (const c of [0, 5, 80_000, 123_450, 123_405]) {
      expect(parsePesos(formatPesosInput(c))).toBe(c)
    }
    expect(formatPesosInput(123_400)).toBe('1234')
    expect(formatPesosInput(123_405)).toBe('1234,05')
  })
})

describe('parsePorcentaje', () => {
  it.each([
    ['35', 3_500],
    ['35,5', 3_550],
    ['35.25', 3_525],
    ['0', 0],
    ['100 %', 10_000],
  ])('%s → %i', (txt, bps) => expect(parsePorcentaje(txt)).toBe(bps))

  it('formatea para editar', () => {
    expect(formatPorcentajeInput(3_550)).toBe('35,5')
    expect(formatPorcentajeInput(3_525)).toBe('35,25')
    expect(formatPorcentajeInput(3_500)).toBe('35')
    expect(formatPorcentajeInput(-1_000)).toBe('-10')
  })
})
