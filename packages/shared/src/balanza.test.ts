import { describe, expect, it } from 'vitest'
import {
  candidatosPlu,
  cantidadDesdePrecio,
  CONFIG_BALANZA_DEFAULT,
  leerEtiquetaBalanza,
  type ConfigBalanza,
} from './balanza'
import { gtinValido } from './catalogo'

/** Builds a valid EAN-13 from its first 12 digits. */
function ean13(doce: string): string {
  for (let d = 0; d <= 9; d++) if (gtinValido(`${doce}${d}`)) return `${doce}${d}`
  throw new Error('sin dígito')
}

const peso: ConfigBalanza = { ...CONFIG_BALANZA_DEFAULT, habilitada: true }

describe('leerEtiquetaBalanza', () => {
  it('desactivada por defecto: es un código común', () => {
    expect(leerEtiquetaBalanza(ean13('200123401250'), CONFIG_BALANZA_DEFAULT)).toBeNull()
  })

  it('peso en gramos con PLU de 5 dígitos', () => {
    // 20 | 01234 | 01250 → PLU 01234, 1,250 kg
    expect(leerEtiquetaBalanza(ean13('200123401250'), peso)).toEqual({
      plu: '01234',
      tipo: 'peso',
      cantidad: 1_250,
    })
  })

  it('PLU de 4 dígitos (valor de 6)', () => {
    const cfg = { ...peso, largoPlu: 4 as const }
    expect(leerEtiquetaBalanza(ean13('211234000750'), cfg)).toEqual({
      plu: '1234',
      tipo: 'peso',
      cantidad: 750,
    })
  })

  it('precio en pesos enteros o con centavos', () => {
    const enteros = { ...peso, tipo: 'precio' as const }
    expect(leerEtiquetaBalanza(ean13('230123403086'), enteros)).toEqual({
      plu: '01234',
      tipo: 'precio',
      precio: 308_600,
    })
    const conCentavos = { ...enteros, decimalesPrecio: 2 as const }
    expect(leerEtiquetaBalanza(ean13('230123403086'), conCentavos)).toMatchObject({ precio: 3_086 })
  })

  it('no es etiqueta: otro prefijo, dígito verificador malo, largo distinto o valor 0', () => {
    expect(leerEtiquetaBalanza('7790895000997', peso)).toBeNull()
    const bueno = ean13('200123401250')
    const malo = `${bueno.slice(0, 12)}${(Number(bueno[12]) + 1) % 10}`
    expect(leerEtiquetaBalanza(malo, peso)).toBeNull()
    expect(leerEtiquetaBalanza('20012340125', peso)).toBeNull()
    expect(leerEtiquetaBalanza(ean13('200123400000'), peso)).toBeNull()
    expect(leerEtiquetaBalanza(ean13('200123401250'), { ...peso, prefijos: ['29'] })).toBeNull()
  })
})

describe('auxiliares', () => {
  it('cantidadDesdePrecio redondea al gramo', () => {
    // $3.086 de un producto a $12.345,67/kg → 0,250 kg
    expect(cantidadDesdePrecio(308_600, 1_234_567)).toBe(250)
    expect(cantidadDesdePrecio(1, 1_234_567)).toBe(1)
  })

  it('candidatosPlu prueba con y sin ceros a la izquierda', () => {
    expect(candidatosPlu('01234')).toEqual(['01234', '1234'])
    expect(candidatosPlu('12345')).toEqual(['12345'])
  })
})
