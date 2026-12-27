import { describe, expect, it } from 'vitest'
import { csvFacturas, csvProductos, escribirCsv } from './exportacion'
import { leerCsvProductos, parsearCsv } from './importacion'

describe('exportación CSV', () => {
  it('escapa separadores, comillas y saltos de línea', () => {
    const t = escribirCsv([
      ['a', 'b;c'],
      ['d "e"', 'f\ng'],
    ])
    expect(t.startsWith('\uFEFF')).toBe(true)
    expect(parsearCsv(t)).toEqual([
      ['a', 'b;c'],
      ['d "e"', 'f\ng'],
    ])
  })

  it('los productos exportados se vuelven a leer igual con la importación', () => {
    const csv = csvProductos([
      {
        nombre: 'Queso; cremoso',
        codigos: ['7790895000997', '6'],
        categoria: 'Fiambres',
        proveedor: null,
        unidadVenta: 'kg',
        costo: 8_000_00,
        margenBps: 5_050,
        precioVenta: 12_040_00,
        alicuotaIvaBps: 1050,
        stockMinimo: 1_500,
        activo: true,
      },
    ])
    const r = leerCsvProductos(csv)
    expect(r.errorArchivo).toBeNull()
    expect(r.errores).toEqual([])
    expect(r.filas[0]).toMatchObject({
      nombre: 'Queso; cremoso',
      codigos: ['7790895000997', '6'],
      categoria: 'Fiambres',
      proveedor: null,
      unidadVenta: 'kg',
      costo: 8_000_00,
      margenBps: 5_050,
      precioVenta: 12_040_00,
      alicuotaIvaBps: 1050,
      stockMinimo: 1_500,
    })
  })

  it('exporta facturas con comprobante, número con ceros e importes en pesos', () => {
    const csv = csvFacturas([
      {
        fecha: '2026-12-20',
        tipo: 6,
        puntoVenta: 6,
        numero: 123,
        cae: '75123456789012',
        caeVencimiento: '2026-12-30',
        neto: 82_645,
        iva: 17_355,
        total: 100_000,
      },
      {
        fecha: '2026-12-21',
        tipo: 8,
        puntoVenta: 6,
        numero: 124,
        cae: '75123456789013',
        caeVencimiento: null,
        neto: 826,
        iva: 174,
        total: 1_000,
      },
    ])
    const filas = parsearCsv(csv)
    expect(filas[0]).toEqual([
      'fecha',
      'comprobante',
      'punto de venta',
      'numero',
      'CAE',
      'vto CAE',
      'neto',
      'IVA',
      'total',
    ])
    expect(filas[1]).toEqual([
      '2026-12-20',
      'Factura B',
      '00006',
      '00000123',
      '75123456789012',
      '2026-12-30',
      '826,45',
      '173,55',
      '1000',
    ])
    // A credit note keeps its label; a null CAE expiry is an empty cell.
    expect(filas[2]?.[1]).toBe('Nota de crédito B')
    expect(filas[2]?.[5]).toBe('')
  })
})
