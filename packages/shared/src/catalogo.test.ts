import { describe, expect, it } from 'vitest'
import {
  gtinValido,
  productoSchema,
  proveedorSchema,
  validarCodigoBarras,
  type ProductoInput,
} from './catalogo'

describe('códigos de barras', () => {
  it('formato', () => {
    expect(validarCodigoBarras('7790895000997')).toBeNull()
    expect(validarCodigoBarras('1234')).toBeNull()
    expect(validarCodigoBarras('6')).toBeNull()
    expect(validarCodigoBarras('')).toMatch(/números/)
    expect(validarCodigoBarras('123456789012345')).toMatch(/entre 1 y 14/)
    expect(validarCodigoBarras('77908950009a7')).toMatch(/números/)
  })

  it('dígito verificador GS1', () => {
    expect(gtinValido('7790895000997')).toBe(true) // EAN-13
    expect(gtinValido('7790895000998')).toBe(false)
    expect(gtinValido('96385074')).toBe(true) // EAN-8
    expect(gtinValido('036000291452')).toBe(true) // UPC-A
    expect(gtinValido('1234')).toBeNull() // interno: no aplica
  })
})

const BASE: ProductoInput = {
  nombre: 'Alfajor triple',
  categoriaId: '',
  proveedorId: null,
  unidadVenta: 'unidad',
  costo: 50_000,
  margenBps: 6_000,
  precioVenta: 80_000,
  alicuotaIvaBps: 2100,
  stockMinimo: 5_000,
  controlaStock: true,
  activo: true,
  codigos: [' 7790895000997 '],
  stockInicial: null,
}

describe('productoSchema', () => {
  const errores = (input: unknown) =>
    productoSchema.safeParse(input).error?.issues.map((i) => i.path.join('.'))

  it('normaliza ids vacíos y recorta códigos', () => {
    const p = productoSchema.parse(BASE)
    expect(p.categoriaId).toBeNull()
    expect(p.codigos).toEqual(['7790895000997'])
  })

  it('rechaza códigos repetidos, inválidos, precio 0 y alícuotas raras', () => {
    expect(errores({ ...BASE, codigos: ['1234', '1234'] })).toEqual(['codigos'])
    expect(errores({ ...BASE, codigos: ['12a'] })).toEqual(['codigos.0'])
    expect(errores({ ...BASE, codigos: ['12'] })).toBeUndefined()
    expect(errores({ ...BASE, precioVenta: 0 })).toEqual(['precioVenta'])
    expect(errores({ ...BASE, alicuotaIvaBps: 1900 })).toEqual(['alicuotaIvaBps'])
    expect(errores({ ...BASE, costo: 10.5 })).toEqual(['costo'])
  })
})

describe('proveedorSchema', () => {
  it('campos opcionales vacíos → null; CUIT normalizado y validado', () => {
    expect(
      proveedorSchema.parse({ nombre: 'Arcor', cuit: '', telefono: '', email: '', notas: '' }),
    ).toEqual({ nombre: 'Arcor', cuit: null, telefono: null, email: null, notas: null })
    expect(
      proveedorSchema.parse({
        nombre: 'A',
        cuit: '30-71234567-1',
        telefono: '',
        email: '',
        notas: '',
      }).cuit,
    ).toBe('30712345671')
    const r = proveedorSchema.safeParse({
      nombre: 'A',
      cuit: '30712345670',
      telefono: '',
      email: 'no-es-mail',
      notas: '',
    })
    expect(r.error?.issues.map((i) => i.path.join('.'))).toEqual(['cuit', 'email'])
  })
})
