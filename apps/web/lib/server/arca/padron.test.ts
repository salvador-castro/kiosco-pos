import { describe, expect, it } from 'vitest'
import { parsearPersona, sobrePersona } from './padron'

const persona = (datos: Record<string, unknown>) => ({
  getPersona_v2Response: { personaReturn: { ...datos } },
})

describe('parsearPersona', () => {
  it('responsable inscripto: razón social, condición e inicio de actividades', () => {
    const r = parsearPersona(
      persona({
        datosGenerales: { razonSocial: 'BUFFET ESTUDIANTIL SA', tipoPersona: 'JURIDICA' },
        datosRegimenGeneral: {
          actividad: [
            { idActividad: '472111', periodo: '201803' },
            { idActividad: '561011', periodo: '201501' },
          ],
        },
      }),
    )
    expect(r).toEqual({
      razonSocial: 'BUFFET ESTUDIANTIL SA',
      condicionIva: 'responsable_inscripto',
      inicioActividades: '2015-01-01',
    })
  })

  it('monotributo persona física: arma el nombre y una sola actividad como objeto', () => {
    const r = parsearPersona(
      persona({
        datosGenerales: { apellido: 'PEREZ', nombre: 'JUAN', tipoPersona: 'FISICA' },
        datosMonotributo: { actividad: { idActividad: '472111', periodo: '202006' } },
      }),
    )
    expect(r).toEqual({
      razonSocial: 'PEREZ JUAN',
      condicionIva: 'monotributo',
      inicioActividades: '2020-06-01',
    })
  })

  it('sin datos de persona (error de constancia): todo en null', () => {
    expect(
      parsearPersona({ getPersona_v2Response: { errorConstancia: { error: 'No existe' } } }),
    ).toEqual({ razonSocial: null, condicionIva: null, inicioActividades: null })
  })

  it('sin régimen ni monotributo: condición en null y sin inicio', () => {
    const r = parsearPersona(persona({ datosGenerales: { razonSocial: 'X SRL' } }))
    expect(r).toEqual({ razonSocial: 'X SRL', condicionIva: null, inicioActividades: null })
  })

  it('período inválido se ignora', () => {
    const r = parsearPersona(
      persona({
        datosGenerales: { razonSocial: 'Y' },
        datosRegimenGeneral: { actividad: { periodo: 'NULL' } },
      }),
    )
    expect(r.inicioActividades).toBeNull()
  })
})

describe('sobrePersona', () => {
  it('incluye cuit representada, idPersona y credenciales', () => {
    const xml = sobrePersona('33714415749', '33714415749', 'tok', 'sig')
    expect(xml).toContain('<cuitRepresentada>33714415749</cuitRepresentada>')
    expect(xml).toContain('<idPersona>33714415749</idPersona>')
    expect(xml).toContain('<token>tok</token>')
    expect(xml).toContain('<sign>sig</sign>')
    expect(xml).toContain('getPersona_v2')
  })
})
