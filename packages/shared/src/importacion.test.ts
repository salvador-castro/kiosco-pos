import { describe, expect, it } from 'vitest'
import { leerCsvProductos, parsearCsv } from './importacion'

describe('parsearCsv', () => {
  it('detecta ; o , y respeta comillas', () => {
    expect(parsearCsv('a;b\n1;"x;y"\n')).toEqual([
      ['a', 'b'],
      ['1', 'x;y'],
    ])
    expect(parsearCsv('\uFEFFa,b\r\n"di ""hola""",2')).toEqual([
      ['a', 'b'],
      ['di "hola"', '2'],
    ])
  })
})

describe('leerCsvProductos', () => {
  it('lee códigos cortos, precio en formato argentino y stock', () => {
    const r = leerCsvProductos(
      'Nombre;Código;Rubro;Precio;Stock inicial\nCafé chico;6;Cafetería;1.800;\nCoca 500;7790895000997 2;Bebidas;2400,50;12\n',
    )
    expect(r.errorArchivo).toBeNull()
    expect(r.errores).toEqual([])
    expect(r.filas).toMatchObject([
      {
        linea: 2,
        nombre: 'Café chico',
        codigos: ['6'],
        categoria: 'Cafetería',
        precioVenta: 180000,
        stockInicial: null,
      },
      {
        linea: 3,
        codigos: ['7790895000997', '2'],
        precioVenta: 240050,
        stockInicial: 12000,
        alicuotaIvaBps: 2100,
      },
    ])
  })

  it('calcula el precio desde costo y margen', () => {
    const r = leerCsvProductos('nombre,costo,margen\nAlfajor,100,50\n')
    expect(r.filas[0]).toMatchObject({ costo: 10000, margenBps: 5000, precioVenta: 15000 })
  })

  it('marca los errores por línea y sigue con las demás', () => {
    // A: precio 0 se acepta. B: el código con letra se descarta y el producto entra igual.
    const r = leerCsvProductos(
      'nombre;codigo;precio;iva\n;1;10;\nA;1;0;\nB;12a;10;\nC;5;10;15\nD;5;10;\nE;5;10;\n',
    )
    expect(r.filas.map((f) => f.nombre)).toEqual(['A', 'B', 'D'])
    expect(r.filas.find((f) => f.nombre === 'A')).toMatchObject({ precioVenta: 0 })
    expect(r.filas.find((f) => f.nombre === 'B')?.codigos).toEqual([])
    expect(r.codigosDescartados).toEqual(['12a'])
    expect(r.errores).toEqual([
      { linea: 2, nombre: '', errores: ['Falta el nombre'] },
      { linea: 5, nombre: 'C', errores: ['IVA inválido (0, 10,5, 21 o 27)'] },
      { linea: 7, nombre: 'E', errores: ['El código 5 ya está en la línea 6'] },
    ])
  })

  it('rechaza un archivo sin las columnas necesarias', () => {
    expect(leerCsvProductos('codigo;precio\n1;2').errorArchivo).toMatch(/nombre/)
    expect(leerCsvProductos('nombre\nA').errorArchivo).toMatch(/precio/)
    expect(leerCsvProductos('').errorArchivo).toMatch(/vacío/)
  })
})
