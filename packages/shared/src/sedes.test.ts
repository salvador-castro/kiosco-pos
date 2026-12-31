import { describe, expect, it } from 'vitest'
import { cajaSchema, emisorDeSede, numeroTicket, sedeSchema } from './sedes'

describe('sedes y cajas', () => {
  it('código de sede: 2 a 4 letras o números, en mayúsculas', () => {
    expect(sedeSchema.parse({ nombre: 'Campus', codigo: ' cam ', domicilio: '' })).toEqual({
      nombre: 'Campus',
      codigo: 'CAM',
      domicilio: null,
      razonSocial: null,
      cuit: null,
      condicionIva: null,
      ingresosBrutos: null,
      inicioActividades: null,
      puntoVenta: null,
    })
    for (const codigo of ['C', 'CAMPU', 'CA-M', ''])
      expect(sedeSchema.safeParse({ nombre: 'X', codigo, domicilio: '' }).success).toBe(false)
  })

  it('datos fiscales: CUIT validado, campos que van juntos y punto de venta', () => {
    const base = { nombre: 'Medrano', codigo: 'MED', domicilio: 'Medrano 951' }
    expect(
      sedeSchema.parse({
        ...base,
        razonSocial: ' Kiosco Medrano SRL ',
        cuit: '20-11111111-2',
        condicionIva: 'responsable_inscripto',
        inicioActividades: '2024-03-01',
        puntoVenta: '3',
      }),
    ).toMatchObject({
      razonSocial: 'Kiosco Medrano SRL',
      cuit: '20111111112',
      condicionIva: 'responsable_inscripto',
      inicioActividades: '2024-03-01',
      puntoVenta: 3,
    })
    const errores = (input: object) =>
      sedeSchema.safeParse({ ...base, ...input }).error?.issues.map((i) => i.path.join('.'))
    expect(errores({ cuit: '20111111113', razonSocial: 'X', condicionIva: 'monotributo' })).toEqual(
      ['cuit'],
    )
    expect(errores({ cuit: '20111111112' })).toEqual(['razonSocial', 'condicionIva'])
    expect(
      errores({
        cuit: '20111111112',
        razonSocial: 'X',
        condicionIva: 'monotributo',
        puntoVenta: 0,
      }),
    ).toEqual(['puntoVenta'])
  })

  it('inicio de actividades en shared: opcional (vacío → null, formato validado)', () => {
    // Este schema lo comparten las cajas: acá la fecha es opcional. La obligación para
    // facturar vive solo en el panel (datosFiscalesPanelSchema), no en shared.
    const base = { nombre: 'Medrano', codigo: 'MED', domicilio: '' }
    const fiscal = {
      ...base,
      razonSocial: 'Kiosco Medrano SRL',
      cuit: '20-11111111-2',
      condicionIva: 'responsable_inscripto' as const,
    }
    expect(sedeSchema.parse({ ...fiscal, inicioActividades: '' }).inicioActividades).toBeNull()
    expect(sedeSchema.parse({ ...fiscal, inicioActividades: '2024-03-01' }).inicioActividades).toBe(
      '2024-03-01',
    )
    expect(
      sedeSchema
        .safeParse({ ...fiscal, inicioActividades: '01/03/2024' })
        .error?.issues.map((i) => i.path.join('.')),
    ).toEqual(['inicioActividades'])
  })

  it('emisor: la sede con CUIT propio, si no el comercio', () => {
    const comercio = {
      razonSocial: 'Comercio SA',
      cuit: '30111111118',
      condicionIva: 'responsable_inscripto' as const,
      ingresosBrutos: null,
      domicilio: 'Central 1',
      inicioActividades: null,
    }
    const sinDatos = { ...comercio, razonSocial: null, cuit: null, condicionIva: null }
    expect(emisorDeSede(sinDatos, comercio)).toBe(comercio)
    const propia = { ...comercio, razonSocial: 'Sede SRL', cuit: '20111111112' }
    expect(emisorDeSede(propia, comercio)).toBe(propia)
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
