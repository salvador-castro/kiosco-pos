import { describe, expect, it } from 'vitest'
import { datosFiscalesPanelSchema } from './sedes'

/**
 * The panel requires inicio de actividades once a sede has a fiscal identity. The shared
 * schema stays lenient (the cajas use it); this rule lives only here and in the API.
 */
describe('datosFiscalesPanelSchema', () => {
  const emisor = {
    razonSocial: 'Kiosco SRL',
    cuit: '20-11111111-2',
    condicionIva: 'responsable_inscripto' as const,
    ingresosBrutos: '',
    puntoVenta: '3',
  }

  it('rechaza guardar datos fiscales sin la fecha de inicio', () => {
    const r = datosFiscalesPanelSchema.safeParse({ ...emisor, inicioActividades: '' })
    expect(r.success).toBe(false)
    expect(r.error!.issues).toContainEqual(
      expect.objectContaining({
        path: ['inicioActividades'],
        message: 'Ingresá la fecha de inicio de actividades',
      }),
    )
  })

  it('acepta guardar datos fiscales con la fecha', () => {
    const r = datosFiscalesPanelSchema.safeParse({ ...emisor, inicioActividades: '2020-01-01' })
    expect(r.success).toBe(true)
    expect(r.data!.inicioActividades).toBe('2020-01-01')
  })

  it('sin datos fiscales no exige la fecha (sede sin emisor propio)', () => {
    const r = datosFiscalesPanelSchema.safeParse({
      razonSocial: '',
      cuit: '',
      condicionIva: '',
      ingresosBrutos: '',
      puntoVenta: '',
      inicioActividades: '',
    })
    expect(r.success).toBe(true)
    expect(r.data!.inicioActividades).toBeNull()
  })
})
