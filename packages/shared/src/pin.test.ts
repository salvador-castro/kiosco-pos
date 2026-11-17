import { describe, expect, it } from 'vitest'
import {
  ESTADO_PIN_INICIAL,
  formatRestante,
  puedeIntentarPin,
  resolverIntentoPin,
  PIN_MAX_INTENTOS,
  duracionBloqueoMs,
  registrarExito,
  registrarFallo,
  verificarBloqueo,
  validarFormatoPin,
  type EstadoPinTerminal,
} from './pin'

const MIN = 60_000
const T0 = Date.UTC(2026, 10, 18, 12, 0, 0)

function fallar(n: number, estado: EstadoPinTerminal = ESTADO_PIN_INICIAL, t = T0) {
  let e = estado
  const eventos = []
  for (let i = 0; i < n; i++) {
    const r = registrarFallo(e, t + i * 1000)
    e = r.estado
    eventos.push(r.evento)
  }
  return { estado: e, eventos }
}

describe('bloqueo por PIN', () => {
  it('4 fallos registran pin_fallido sin bloquear', () => {
    const { estado, eventos } = fallar(PIN_MAX_INTENTOS - 1)
    expect(eventos.every((e) => e.tipo === 'pin_fallido')).toBe(true)
    expect(eventos.at(-1)?.detalle.restantes).toBe(1)
    expect(verificarBloqueo(estado, T0 + 10_000).bloqueado).toBe(false)
  })

  it('el 5.º fallo bloquea 5 minutos y registra pin_bloqueo', () => {
    const { estado, eventos } = fallar(PIN_MAX_INTENTOS)
    expect(eventos.at(-1)?.tipo).toBe('pin_bloqueo')
    const ultimo = T0 + 4000
    expect(verificarBloqueo(estado, ultimo + 4 * MIN).bloqueado).toBe(true)
    expect(verificarBloqueo(estado, ultimo + 5 * MIN).bloqueado).toBe(false)
  })

  it('no permite validar PINs mientras está bloqueada', () => {
    const { estado } = fallar(PIN_MAX_INTENTOS)
    expect(() => registrarFallo(estado, T0 + 10_000)).toThrow(/bloqueada/)
  })

  it('bloqueos consecutivos duplican la duración hasta 60 min', () => {
    expect([1, 2, 3, 4, 5, 6].map((n) => duracionBloqueoMs(n) / MIN)).toEqual([
      5, 10, 20, 40, 60, 60,
    ])
    const primero = fallar(PIN_MAX_INTENTOS).estado
    const t1 = T0 + 10 * MIN
    const segundo = fallar(PIN_MAX_INTENTOS, primero, t1).estado
    expect(segundo.bloqueosConsecutivos).toBe(2)
    expect((segundo.bloqueadoHasta ?? 0) - (t1 + 4000)).toBe(10 * MIN)
  })

  it('un login correcto resetea contadores', () => {
    const { estado } = fallar(3)
    const { estado: ok, evento } = registrarExito(estado, T0 + 5000)
    expect(evento).toEqual({ tipo: 'pin_ok', detalle: { fallos_previos: 3 } })
    expect(ok.fallosConsecutivos).toBe(0)
    expect(ok.bloqueosConsecutivos).toBe(0)
  })

  it('atrasar el reloj no desbloquea', () => {
    const { estado } = fallar(PIN_MAX_INTENTOS)
    const v = verificarBloqueo(estado, T0 - 24 * 60 * MIN)
    expect(v.bloqueado).toBe(true)
    expect(v.restanteMs).toBe(5 * MIN)
  })
})

describe('validarFormatoPin', () => {
  it('admin y encargado necesitan 6 a 8 dígitos', () => {
    expect(validarFormatoPin('admin', '4821')).toMatch(/entre 6 y 8/)
    expect(validarFormatoPin('encargado', '482193')).toBeNull()
    expect(validarFormatoPin('admin', '482193751')).toMatch(/entre 6 y 8/)
  })
  it('cajero acepta 4 a 6 dígitos', () => {
    expect(validarFormatoPin('cajero', '4821')).toBeNull()
    expect(validarFormatoPin('cajero', '4821937')).toMatch(/entre 4 y 6/)
  })
  it('rechaza no numéricos, repetidos y secuencias', () => {
    expect(validarFormatoPin('cajero', '12a4')).toMatch(/números/)
    expect(validarFormatoPin('cajero', '1111')).toMatch(/repetido/)
    expect(validarFormatoPin('cajero', '1234')).toMatch(/secuencia/)
    expect(validarFormatoPin('admin', '987654')).toMatch(/secuencia/)
  })
})

describe('resolverIntentoPin', () => {
  it('PIN correcto → ok y resetea el contador', () => {
    const { estado } = fallar(3)
    const r = resolverIntentoPin(estado, true, T0 + 10_000)
    expect(r.tipo).toBe('ok')
    if (r.tipo !== 'ok') return
    expect(r.estado.fallosConsecutivos).toBe(0)
    expect(r.evento).toEqual({ tipo: 'pin_ok', detalle: { fallos_previos: 3 } })
  })

  it('PIN incorrecto → fallido con los intentos restantes', () => {
    const r = resolverIntentoPin(ESTADO_PIN_INICIAL, false, T0)
    expect(r).toMatchObject({ tipo: 'fallido', restantes: PIN_MAX_INTENTOS - 1 })
  })

  it('el quinto fallo → bloqueo con el tiempo restante', () => {
    const { estado } = fallar(PIN_MAX_INTENTOS - 1)
    const r = resolverIntentoPin(estado, false, T0 + 60_000)
    expect(r).toMatchObject({ tipo: 'bloqueo', restanteMs: 5 * MIN })
    if (r.tipo === 'bloqueo') expect(r.evento.tipo).toBe('pin_bloqueo')
  })

  it('bloqueada → no evalúa el PIN aunque sea correcto', () => {
    const { estado } = fallar(PIN_MAX_INTENTOS)
    const r = resolverIntentoPin(estado, true, T0 + MIN)
    expect(r.tipo).toBe('bloqueado')
    expect(puedeIntentarPin(estado, T0 + MIN)).toMatchObject({ tipo: 'bloqueado' })
  })

  it('vencido el bloqueo se puede volver a intentar', () => {
    const { estado } = fallar(PIN_MAX_INTENTOS)
    expect(puedeIntentarPin(estado, T0 + 6 * MIN)).toBeNull()
    expect(resolverIntentoPin(estado, true, T0 + 6 * MIN).tipo).toBe('ok')
  })
})

describe('formatRestante', () => {
  it.each([
    [0, '0:00'],
    [1, '0:01'],
    [59_001, '1:00'],
    [5 * MIN, '5:00'],
    [5 * MIN - 1000, '4:59'],
    [60 * MIN, '60:00'],
  ])('%i ms → %s', (ms, txt) => expect(formatRestante(ms)).toBe(txt))
})
