import { describe, expect, it } from 'vitest'
import { cajaSchema, numeroTicket, sedeSchema } from './sedes'

describe('sedes y cajas', () => {
  it('código de sede: 2 a 4 letras o números, en mayúsculas', () => {
    expect(sedeSchema.parse({ nombre: 'Campus', codigo: ' cam ', domicilio: '' })).toEqual({
      nombre: 'Campus',
      codigo: 'CAM',
      domicilio: null,
    })
    for (const codigo of ['C', 'CAMPU', 'CA-M', ''])
      expect(sedeSchema.safeParse({ nombre: 'X', codigo, domicilio: '' }).success).toBe(false)
  })

  it('número de caja entre 1 y 99', () => {
    expect(cajaSchema.parse({ nombre: 'Caja 3', numero: '3' })).toEqual({
      nombre: 'Caja 3',
      numero: 3,
    })
    expect(cajaSchema.safeParse({ nombre: 'Caja', numero: 0 }).success).toBe(false)
  })

  it('numeroTicket: sede, caja y venta', () => {
    expect(numeroTicket('CAM', 3, 123)).toBe('CAM-C03-000123')
    expect(numeroTicket('MED', 12, 1)).toBe('MED-C12-000001')
  })
})
