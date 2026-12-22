import { describe, expect, it } from 'vitest'
import {
  antiguedadTurno,
  calculadoPorMedio,
  diferenciaApertura,
  efectivoCalculado,
  montoRetiroCierre,
  resolverArqueo,
  validarEfectivoDejado,
  validarRetiro,
  type DatosCalculoTurno,
} from './turnos'

const datos: DatosCalculoTurno = {
  montoInicial: 1_000_000, // $10.000
  cobrosPorMedio: { efectivo: 4_530_000, debito: 1_200_000, qr_mp: 300_000 },
  movimientos: [
    { tipo: 'retiro', monto: 2_000_000 },
    { tipo: 'ingreso', monto: 50_000 },
  ],
}

describe('efectivo calculado', () => {
  it('inicial + cobros en efectivo + ingresos − retiros', () => {
    expect(efectivoCalculado(datos)).toBe(1_000_000 + 4_530_000 + 50_000 - 2_000_000)
  })
  it('el retiro de cierre también descuenta', () => {
    expect(
      efectivoCalculado({ ...datos, movimientos: [{ tipo: 'retiro_cierre', monto: 100 }] }),
    ).toBe(5_529_900)
  })
  it('por medio: efectivo con movimientos, el resto lo cobrado (0 si no hubo)', () => {
    expect(calculadoPorMedio(datos)).toEqual({
      efectivo: 3_580_000,
      debito: 1_200_000,
      credito: 0,
      qr_mp: 300_000,
      transferencia: 0,
      vale: 0,
    })
  })
  it('vales: lo que quedó debiendo no es plata; lo que pagan de vales entra al turno', () => {
    const conVales: DatosCalculoTurno = {
      ...datos,
      cobrosPorMedio: { ...datos.cobrosPorMedio, vale: 700_000 },
      cobrosVale: { efectivo: 200_000, transferencia: 150_000 },
    }
    expect(efectivoCalculado(conVales)).toBe(3_580_000 + 200_000)
    const c = calculadoPorMedio(conVales)
    expect(c).toMatchObject({ efectivo: 3_780_000, transferencia: 150_000, vale: 700_000 })
    // The vale is never a line to count at closing.
    const r = resolverArqueo(c, { efectivo: 3_780_000 })
    expect(r.lineas.map((l) => l.medio)).toEqual(['efectivo', 'debito', 'qr_mp', 'transferencia'])
    expect(r.diferencia).toBe(0)
  })
})

describe('arqueo ciego', () => {
  const calculado = calculadoPorMedio(datos)

  it('efectivo siempre; medios no declarados = calculado, sin diferencia', () => {
    const r = resolverArqueo(calculado, { efectivo: 3_550_000 })
    expect(r.lineas).toEqual([
      {
        medio: 'efectivo',
        calculado: 3_580_000,
        declarado: 3_550_000,
        contado: true,
        diferencia: -30_000,
      },
      {
        medio: 'debito',
        calculado: 1_200_000,
        declarado: 1_200_000,
        contado: false,
        diferencia: 0,
      },
      { medio: 'qr_mp', calculado: 300_000, declarado: 300_000, contado: false, diferencia: 0 },
    ])
    expect(r.diferencia).toBe(-30_000)
  })

  it('medios declarados suman su diferencia; se incluye un medio sin ventas si se declaró', () => {
    const r = resolverArqueo(calculado, {
      efectivo: 3_580_000,
      otros: { debito: 1_190_000, transferencia: 10_000, qr_mp: null },
    })
    expect(r.lineas.map((l) => [l.medio, l.contado, l.diferencia])).toEqual([
      ['efectivo', true, 0],
      ['debito', true, -10_000],
      ['qr_mp', false, 0],
      ['transferencia', true, 10_000],
    ])
    expect(r.diferencia).toBe(0)
  })

  it('rechaza montos inválidos', () => {
    expect(() => resolverArqueo(calculado, { efectivo: -1 })).toThrow(RangeError)
    expect(() => resolverArqueo(calculado, { efectivo: 0, otros: { credito: 1.5 } })).toThrow(
      RangeError,
    )
  })
})

describe('retiros, cierre y apertura', () => {
  it('no se retira más que el efectivo calculado', () => {
    expect(validarRetiro(0, 1000)).toMatch(/mayor a cero/)
    expect(validarRetiro(1001, 1000)).toMatch(/No podés retirar más/)
    expect(validarRetiro(1000, 1000)).toBeNull()
  })

  it('lo que queda en caja no supera lo contado; el resto es el retiro de cierre', () => {
    expect(validarEfectivoDejado(1_000_001, 1_000_000)).toMatch(/más efectivo/)
    expect(validarEfectivoDejado(-1, 1_000_000)).toMatch(/inválido/)
    expect(validarEfectivoDejado(1_000_000, 3_550_000)).toBeNull()
    expect(montoRetiroCierre(3_550_000, 1_000_000)).toBe(2_550_000)
    expect(montoRetiroCierre(1_000_000, 1_000_000)).toBe(0)
  })

  it('diferencia de apertura contra lo que dejó el turno anterior', () => {
    expect(diferenciaApertura(null, 500_000)).toBe(0)
    expect(diferenciaApertura(1_000_000, 990_000)).toBe(-10_000)
  })
})

describe('antigüedad del turno ajeno', () => {
  const tz = 'America/Argentina/Buenos_Aires' // UTC−3
  const ahora = new Date('2026-11-18T14:30:00.000Z') // miércoles 18/11 11:30

  it('del mismo día: "hoy HH:MM", no se destaca', () => {
    expect(antiguedadTurno(new Date('2026-11-18T11:02:00.000Z'), ahora, tz)).toEqual({
      deOtroDia: false,
      texto: 'hoy 08:02',
    })
  })
  it('de ayer: "ayer 17:00", se destaca (aunque hayan pasado menos de 24 h)', () => {
    expect(antiguedadTurno(new Date('2026-11-17T20:00:00.000Z'), ahora, tz)).toEqual({
      deOtroDia: true,
      texto: 'ayer 17:00',
    })
  })
  it('más viejo: día de la semana y fecha', () => {
    const r = antiguedadTurno(new Date('2026-11-16T20:00:00.000Z'), ahora, tz)
    expect(r.deOtroDia).toBe(true)
    expect(r.texto).toMatch(/^lunes 16\/11 17:00$/)
  })
  it('usa el día local, no el UTC (00:30 local sigue siendo "hoy")', () => {
    const tarde = new Date('2026-11-19T02:59:00.000Z') // 18/11 23:59 local
    expect(antiguedadTurno(new Date('2026-11-18T03:30:00.000Z'), tarde, tz)).toEqual({
      deOtroDia: false,
      texto: 'hoy 00:30',
    })
  })
})
