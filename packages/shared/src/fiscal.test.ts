import { describe, expect, it } from 'vitest'
import {
  desgloseIva,
  numeroComprobante,
  tipoFactura,
  tipoNotaCredito,
  TIPOS_COMPROBANTE,
  urlQrFiscal,
} from './fiscal'

describe('desgloseIva', () => {
  it('una sola alícuota: base = total / 1,21', () => {
    expect(desgloseIva([{ subtotal: 121_00, alicuotaIvaBps: 2100 }], 0)).toEqual({
      total: 121_00,
      neto: 100_00,
      iva: 21_00,
      alicuotas: [{ alicuotaIvaBps: 2100, idArca: 5, base: 100_00, iva: 21_00 }],
    })
  })

  it('varias alícuotas con descuento: las partes suman exacto el total', () => {
    const d = desgloseIva(
      [
        { subtotal: 1_000_00, alicuotaIvaBps: 2100 },
        { subtotal: 333_33, alicuotaIvaBps: 1050 },
        { subtotal: 50_00, alicuotaIvaBps: 2100 },
        { subtotal: 10_01, alicuotaIvaBps: 0 },
      ],
      100_00,
    )
    expect(d.total).toBe(1_293_34)
    expect(d.neto + d.iva).toBe(d.total)
    expect(d.alicuotas.reduce((a, x) => a + x.base + x.iva, 0)).toBe(d.total)
    expect(d.alicuotas.map((a) => a.idArca)).toEqual([3, 4, 5])
    expect(d.alicuotas[0]?.iva).toBe(0)
    for (const a of d.alicuotas) {
      expect(
        Math.abs(a.iva - Math.round((a.base * a.alicuotaIvaBps) / 10_000)),
      ).toBeLessThanOrEqual(1)
    }
  })

  it('rechaza alícuotas que ARCA no tiene y descuentos mayores al subtotal', () => {
    expect(() => desgloseIva([{ subtotal: 100, alicuotaIvaBps: 1900 }], 0)).toThrow(/19%/)
    expect(() => desgloseIva([{ subtotal: 100, alicuotaIvaBps: 2100 }], 101)).toThrow()
  })
})

describe('comprobantes', () => {
  it('tipo según la condición frente al IVA, y su nota de crédito', () => {
    expect(tipoFactura('monotributo')).toBe(TIPOS_COMPROBANTE.facturaC)
    expect(tipoFactura('responsable_inscripto')).toBe(TIPOS_COMPROBANTE.facturaB)
    expect(tipoNotaCredito(6)).toBe(8)
    expect(tipoNotaCredito(11)).toBe(13)
    expect(() => tipoNotaCredito(8)).toThrow()
    expect(numeroComprobante(6, 1234)).toBe('00006-00001234')
  })

  it('el QR lleva los números como números (sin ceros adelante ni comillas)', () => {
    const url = urlQrFiscal({
      fecha: '2026-12-24',
      cuit: '33714415749',
      puntoVenta: 6,
      tipo: 6,
      numero: 1234,
      total: 1_500_50,
      cae: '76123456789012',
    })
    const p = new URL(url).searchParams.get('p') ?? ''
    expect(url.startsWith('https://www.afip.gob.ar/fe/qr/?p=')).toBe(true)
    expect(JSON.parse(Buffer.from(p, 'base64').toString('utf8'))).toEqual({
      ver: 1,
      fecha: '2026-12-24',
      cuit: 33714415749,
      ptoVta: 6,
      tipoCmp: 6,
      nroCmp: 1234,
      importe: 1500.5,
      moneda: 'PES',
      ctz: 1,
      tipoDocRec: 99,
      nroDocRec: 0,
      tipoCodAut: 'E',
      codAut: 76123456789012,
    })
  })
})
