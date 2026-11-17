import { describe, expect, it } from 'vitest'
import type { ProductoDetalle } from '@/db/repos/productos'
import {
  aFormulario,
  desdeFormulario,
  FORM_VACIO,
  margenRecalculado,
  NINGUNO,
  precioRecalculado,
} from './producto-form'

const SIN_REDONDEO = { paso: 0, modo: 'arriba' as const }

describe('recalcular precio y margen', () => {
  it('costo + margen → precio, con redondeo', () => {
    expect(precioRecalculado('500', '60', SIN_REDONDEO)).toBe('800')
    expect(precioRecalculado('333,33', '35,5', SIN_REDONDEO)).toBe('451,66')
    expect(precioRecalculado('333,33', '35,5', { paso: 5_000, modo: 'arriba' })).toBe('500')
    expect(precioRecalculado('', '60', SIN_REDONDEO)).toBeNull()
    expect(precioRecalculado('500', 'x', SIN_REDONDEO)).toBeNull()
  })

  it('precio → margen sobre el costo', () => {
    expect(margenRecalculado('500', '800')).toBe('60')
    expect(margenRecalculado('300', '400')).toBe('33,33')
    expect(margenRecalculado('', '800')).toBeNull()
  })
})

describe('desdeFormulario', () => {
  const base = { ...FORM_VACIO, nombre: 'Alfajor', costo: '500', precio: '800', margen: '60' }

  it('convierte texto a centavos, milésimas y puntos básicos', () => {
    const r = desdeFormulario({ ...base, stockMinimo: '5', stockInicial: '24', codigos: ['1234'] })
    expect(r).toEqual({
      ok: true,
      datos: expect.objectContaining({
        categoriaId: null,
        costo: 50_000,
        margenBps: 6_000,
        precioVenta: 80_000,
        alicuotaIvaBps: 2100,
        stockMinimo: 5_000,
        stockInicial: 24_000,
        codigos: ['1234'],
      }),
    })
  })

  it('kg acepta decimales; unidad no', () => {
    const kg = desdeFormulario({ ...base, unidadVenta: 'kg', stockInicial: '2,5' })
    expect(kg.ok && kg.datos.stockInicial).toBe(2_500)
    const un = desdeFormulario({ ...base, stockInicial: '2,5' })
    expect(un).toEqual({ ok: false, errores: { stockInicial: 'Número entero' } })
  })

  it('sin costo no hay margen; stock vacío = 0 / sin stock inicial', () => {
    const r = desdeFormulario({ ...base, costo: '', margen: '60' })
    expect(r.ok && r.datos).toMatchObject({
      costo: 0,
      margenBps: null,
      stockInicial: null,
      stockMinimo: 0,
    })
  })

  it('errores por campo', () => {
    expect(desdeFormulario({ ...FORM_VACIO, costo: 'abc', margen: 'x' })).toEqual({
      ok: false,
      errores: {
        nombre: 'Ingresá un nombre',
        costo: expect.stringMatching(/inválido/),
        precio: 'Ingresá el precio de venta',
        margen: 'Porcentaje inválido',
      },
    })
  })
})

describe('aFormulario', () => {
  it('ida y vuelta conserva los valores', () => {
    const detalle = {
      id: 'p1',
      nombre: 'Queso',
      categoriaId: null,
      proveedorId: 'prov',
      unidadVenta: 'kg',
      costo: 1_000_000,
      margenBps: 4_000,
      precioVenta: 1_400_000,
      alicuotaIvaBps: 1050,
      stockMinimo: 500,
      controlaStock: true,
      activo: true,
      codigos: ['2001234'],
      stock: 0,
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
      version: 1,
      creadoPor: null,
      revisionPendiente: false,
      porSede: [],
      creadoPorNombre: null,
    } satisfies ProductoDetalle
    const f = aFormulario(detalle)
    expect(f).toMatchObject({
      categoriaId: NINGUNO,
      costo: '10000',
      precio: '14000',
      margen: '40',
      stockMinimo: '0,500',
    })
    const r = desdeFormulario(f)
    expect(r.ok && r.datos).toMatchObject({
      costo: 1_000_000,
      precioVenta: 1_400_000,
      margenBps: 4_000,
      alicuotaIvaBps: 1050,
      stockMinimo: 500,
      proveedorId: 'prov',
    })
  })
})
