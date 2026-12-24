import { describe, expect, it } from 'vitest'
import { ajusteStockSchema, compraSchema, envioManualSchema, sinAsignar } from './stock'

const S1 = '018f0000-0000-7000-8000-000000000001'
const S2 = '018f0000-0000-7000-8000-000000000002'
const P1 = '018f0000-0000-7000-8000-0000000000a1'

const compra = (reparto: { sedeId: string; cantidad: number }[], cantidad = 48_000) => ({
  proveedorId: null,
  proveedorNuevo: 'Distribuidora',
  numeroComprobante: null,
  fecha: '2026-12-24',
  notas: null,
  items: [{ productoId: P1, cantidad, costoUnitario: 50_000, reparto }],
})

describe('stock', () => {
  it('ajuste con signo y merma siempre positiva', () => {
    expect(
      ajusteStockSchema.safeParse({
        tipo: 'ajuste',
        productoId: 'p',
        cantidad: -2000,
        motivo: 'conteo',
      }).success,
    ).toBe(true)
    expect(
      ajusteStockSchema.safeParse({ tipo: 'ajuste', productoId: 'p', cantidad: 0, motivo: 'x' })
        .success,
    ).toBe(false)
    expect(
      ajusteStockSchema.safeParse({
        tipo: 'merma',
        productoId: 'p',
        cantidad: -1000,
        motivo: 'roto',
      }).success,
    ).toBe(false)
    expect(
      ajusteStockSchema.safeParse({ tipo: 'merma', productoId: 'p', cantidad: 1000, motivo: ' ' })
        .success,
    ).toBe(false)
  })

  it('una compra se reparte entre sedes y lo que falta queda sin asignar', () => {
    const ok = compraSchema.parse(
      compra([
        { sedeId: S1, cantidad: 20_000 },
        { sedeId: S2, cantidad: 20_000 },
      ]),
    )
    expect(ok.items.map(sinAsignar)).toEqual([8_000])
    expect(compraSchema.safeParse(compra([{ sedeId: S1, cantidad: 50_000 }])).success).toBe(false)
    expect(
      compraSchema.safeParse(
        compra([
          { sedeId: S1, cantidad: 1 },
          { sedeId: S1, cantidad: 1 },
        ]),
      ).success,
    ).toBe(false)
  })

  it('envío manual sin productos repetidos', () => {
    const item = { productoId: P1, cantidad: 1000 }
    expect(envioManualSchema.safeParse({ sedeId: S1, notas: null, items: [item] }).success).toBe(
      true,
    )
    expect(
      envioManualSchema.safeParse({ sedeId: S1, notas: null, items: [item, item] }).success,
    ).toBe(false)
  })
})
