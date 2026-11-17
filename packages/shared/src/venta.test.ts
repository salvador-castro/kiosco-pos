import { describe, expect, it } from 'vitest'
import {
  agregarItem,
  aplicarDescuento,
  CARRITO_VACIO,
  cambiarCantidad,
  cambiarPrecio,
  cantidadEnCarrito,
  descuentoEfectivoBps,
  descuentoRequiereAutorizacion,
  evaluarStock,
  parseMultiplicador,
  quitarItem,
  resolverPagos,
  sumarUnidad,
  totales,
  type Carrito,
  type ProductoVendible,
} from './venta'

const alfajor: ProductoVendible = {
  id: 'p-alfajor',
  nombre: 'Alfajor',
  unidadVenta: 'unidad',
  precioVenta: 80_000,
  alicuotaIvaBps: 2100,
  controlaStock: true,
}
const queso: ProductoVendible = {
  id: 'p-queso',
  nombre: 'Queso',
  unidadVenta: 'kg',
  precioVenta: 1_234_567,
  alicuotaIvaBps: 2100,
  controlaStock: true,
}

function ids() {
  let n = 0
  return () => `l${++n}`
}

describe('carrito', () => {
  it('el mismo producto por unidad suma a la línea; por kg va en línea nueva', () => {
    const id = ids()
    let c: Carrito = CARRITO_VACIO
    c = agregarItem(c, alfajor, 1000, id).carrito
    const r = agregarItem(c, alfajor, 2000, id)
    expect(r.itemId).toBe('l1')
    c = r.carrito
    c = agregarItem(c, queso, 250, id).carrito
    c = agregarItem(c, queso, 500, id).carrito
    expect(c.items.map((i) => [i.id, i.cantidad])).toEqual([
      ['l1', 3000],
      ['l2', 250],
      ['l3', 500],
    ])
  })

  it('una línea con precio cambiado (F9) no recibe más unidades', () => {
    const id = ids()
    let c = agregarItem(CARRITO_VACIO, alfajor, 1000, id).carrito
    c = cambiarPrecio(c, 'l1', 70_000, 'enc')
    c = agregarItem(c, alfajor, 1000, id).carrito
    expect(c.items.map((i) => [i.id, i.precioUnitario, i.precioOriginal])).toEqual([
      ['l1', 70_000, 80_000],
      ['l2', 80_000, null],
    ])
    // A second change keeps the catalog price as the original.
    c = cambiarPrecio(c, 'l1', 60_000, null)
    expect(c.items[0]?.precioOriginal).toBe(80_000)
  })

  it('+/- nunca baja de 1 unidad; F4 por unidad exige enteros', () => {
    const id = ids()
    let c = agregarItem(CARRITO_VACIO, alfajor, 1000, id).carrito
    c = sumarUnidad(c, 'l1', -1)
    expect(c.items[0]?.cantidad).toBe(1000)
    c = sumarUnidad(c, 'l1', 1)
    expect(c.items[0]?.cantidad).toBe(2000)
    expect(() => cambiarCantidad(c, 'l1', 1500)).toThrow(/por unidad/)
    expect(() => cambiarCantidad(c, 'l1', 0)).toThrow()
    expect(cambiarCantidad(c, 'l1', 5000).items[0]?.cantidad).toBe(5000)
  })

  it('totales con subtotal por línea en milésimas y descuento', () => {
    const id = ids()
    let c = agregarItem(CARRITO_VACIO, alfajor, 3000, id).carrito // 3 × $800
    c = agregarItem(c, queso, 250, id).carrito // 0,250 kg × $12.345,67 = $3.086,42 (redondeo)
    expect(totales(c)).toEqual({ subtotal: 548_642, descuento: 0, total: 548_642, unidades: 4 })
    c = aplicarDescuento(c, { tipo: 'porcentaje', valor: 1000, autorizadoPor: null })
    expect(totales(c)).toMatchObject({ descuento: 54_864, total: 493_778 })
    c = aplicarDescuento(c, { tipo: 'monto', valor: 10_000_000, autorizadoPor: null })
    expect(totales(c)).toMatchObject({ descuento: 548_642, total: 0 })
    expect(totales(quitarItem(c, 'l2'))).toMatchObject({ subtotal: 240_000 })
  })

  it('descuento: % efectivo y tope', () => {
    expect(descuentoEfectivoBps({ tipo: 'monto', valor: 1_000, autorizadoPor: null }, 30_000)).toBe(
      334,
    )
    const d10 = { tipo: 'porcentaje' as const, valor: 1000, autorizadoPor: null }
    expect(descuentoRequiereAutorizacion(d10, 100_000, 0)).toBe(true)
    expect(descuentoRequiereAutorizacion(d10, 100_000, 1000)).toBe(false)
    const m = { tipo: 'monto' as const, valor: 10_001, autorizadoPor: null }
    expect(descuentoRequiereAutorizacion(m, 100_000, 1000)).toBe(true)
  })
})

describe('resolverPagos', () => {
  it('efectivo con vuelto', () => {
    expect(resolverPagos(73_500, [{ medio: 'efectivo', monto: 100_000 }])).toEqual({
      ok: true,
      pagos: [{ medio: 'efectivo', monto: 73_500, vuelto: 26_500 }],
      vuelto: 26_500,
    })
  })

  it('pago combinado: débito + efectivo, el vuelto sale del efectivo', () => {
    expect(
      resolverPagos(100_000, [
        { medio: 'debito', monto: 60_000 },
        { medio: 'efectivo', monto: 50_000 },
      ]),
    ).toEqual({
      ok: true,
      pagos: [
        { medio: 'debito', monto: 60_000, vuelto: 0 },
        { medio: 'efectivo', monto: 40_000, vuelto: 10_000 },
      ],
      vuelto: 10_000,
    })
  })

  it('falta plata, tarjeta por encima del total, o efectivo que sobra entero', () => {
    expect(resolverPagos(100_000, [{ medio: 'efectivo', monto: 90_000 }])).toMatchObject({
      ok: false,
      restante: 10_000,
    })
    expect(resolverPagos(100_000, [{ medio: 'credito', monto: 120_000 }])).toMatchObject({
      ok: false,
      error: expect.stringMatching(/no dan vuelto/),
    })
    expect(
      resolverPagos(100_000, [
        { medio: 'debito', monto: 100_000 },
        { medio: 'efectivo', monto: 5_000 },
      ]),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/Sobra/) })
  })

  it('total 0 (descuento del 100%) no necesita pagos; montos 0 se ignoran', () => {
    expect(resolverPagos(0, [])).toEqual({ ok: true, pagos: [], vuelto: 0 })
    expect(resolverPagos(0, [{ medio: 'efectivo', monto: 0 }])).toEqual({
      ok: true,
      pagos: [],
      vuelto: 0,
    })
  })
})

describe('stock y multiplicador', () => {
  it('evaluarStock según la política', () => {
    expect(evaluarStock('avisar', true, 2000, 3000)).toBe('aviso')
    expect(evaluarStock('bloquear', true, 2000, 3000)).toBe('bloqueo')
    expect(evaluarStock('permitir', true, 2000, 3000)).toBe('ok')
    expect(evaluarStock('bloquear', false, 0, 3000)).toBe('ok')
    expect(evaluarStock('bloquear', true, 3000, 3000)).toBe('ok')
  })

  it('cantidadEnCarrito suma todas las líneas del producto', () => {
    const id = ids()
    let c = agregarItem(CARRITO_VACIO, queso, 250, id).carrito
    c = agregarItem(c, queso, 500, id).carrito
    expect(cantidadEnCarrito(c, 'p-queso')).toBe(750)
  })

  it('parseMultiplicador', () => {
    expect(parseMultiplicador('3*7790895000997')).toEqual({ cantidad: 3, resto: '7790895000997' })
    expect(parseMultiplicador(' 12 * coca ')).toEqual({ cantidad: 12, resto: 'coca' })
    expect(parseMultiplicador('0*123')).toBeNull()
    expect(parseMultiplicador('7790895000997')).toBeNull()
  })
})
