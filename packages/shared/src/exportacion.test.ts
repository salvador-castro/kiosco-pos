import { describe, expect, it } from 'vitest'
import { csvProductos, escribirCsv } from './exportacion'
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
})
