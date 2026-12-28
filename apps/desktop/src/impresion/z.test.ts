import { describe, expect, it } from 'vitest'
import type { ResumenTurno } from '@/db/repos/turnos'
import { aTexto } from './ticket'
import { armarComprobanteMovimiento, armarZDiario, armarZTurno, type CabeceraImpresion } from './z'

const cab: CabeceraImpresion = {
  comercio: 'Kiosco Demo',
  emisor: { razonSocial: null, cuit: null },
  sede: { nombre: 'Medrano', codigo: 'MED' },
  caja: { nombre: 'Caja 1', numero: 1 },
}
const tz = 'America/Argentina/Buenos_Aires'
const o = { ancho: 48, impreso: new Date('2026-11-19T18:00:00.000Z'), zonaHoraria: tz }

const resumen = (cambios: Partial<ResumenTurno['turno']> = {}): ResumenTurno => ({
  turno: {
    id: 't1',
    numero: 3,
    sedeId: 's',
    cajaId: 'c',
    cajaNombre: 'Caja 1',
    cajaNumero: 1,
    perfilId: 'p',
    duenio: 'Ana',
    abiertoEn: '2026-11-19T11:02:00.000Z',
    cerradoEn: '2026-11-19T17:00:00.000Z',
    estado: 'cerrado',
    montoSugerido: 100_000,
    montoInicial: 90_000,
    diferenciaApertura: -10_000,
    motivoDiferenciaApertura: 'faltaba un billete',
    cerradoPor: 'Ana',
    cierreForzado: false,
    autorizadoCierrePor: null,
    diferencia: -1_000,
    efectivoDejado: 100_000,
    ...cambios,
  },
  ventas: { cantidad: 3, total: 240_000, descuentos: 0 },
  cobrosPorMedio: { efectivo: 160_000, debito: 80_000 },
  cobrosVale: {},
  movimientos: [
    {
      id: 'm1',
      tipo: 'retiro',
      monto: 50_000,
      motivo: 'proveedor',
      perfil: 'Ana',
      autorizadoPor: 'Beto',
      createdAt: '',
    },
    {
      id: 'm2',
      tipo: 'retiro_cierre',
      monto: 99_000,
      motivo: 'cierre de turno',
      perfil: 'Ana',
      autorizadoPor: null,
      createdAt: '',
    },
  ],
  calculado: { efectivo: 200_000, debito: 80_000, credito: 0, qr_mp: 0, transferencia: 0, vale: 0 },
  arqueo: [
    { medio: 'efectivo', calculado: 200_000, declarado: 199_000, contado: true },
    { medio: 'debito', calculado: 80_000, declarado: 80_000, contado: false },
  ],
  contadores: {
    itemsQuitados: { cantidad: 1, monto: 80_000 },
    ventasCanceladas: { cantidad: 0, monto: 0 },
    descuentos: { cantidad: 0, monto: 0 },
    preciosModificados: { cantidad: 0, monto: 0 },
    cajonManual: 2,
    retirosAutorizados: 1,
  },
})

describe('Z del turno', () => {
  it('solo ventas por tipo de pago y efectivo inicial / al cierre', () => {
    const txt = aTexto(armarZTurno(resumen(), cab, o), 48)
    for (const esperado of [
      'CIERRE DE TURNO (Z)',
      'Turno #3',
      'MED-C01',
      'Empleado: Ana',
      'Apertura                        19/11/2026 08:02',
      'VENTAS',
      'EFECTIVO',
      'Firma:',
    ]) {
      expect(txt).toContain(esperado)
    }
    expect(txt).toMatch(/ {2}Efectivo\s+\$1\.600,00/)
    expect(txt).toMatch(/ {2}Débito\s+\$800,00/)
    expect(txt).toMatch(/Total vendido\s+\$2\.400,00/)
    expect(txt).toMatch(/Inicial\s+\$900,00/)
    expect(txt).toMatch(/Al cierre\s+\$2\.000,00/)
    // Simplified by request: no cash-flow detail, arqueo or control counters.
    expect(txt).not.toContain('Debería haber')
    expect(txt).not.toContain('Diferencia de apertura')
    expect(txt).not.toContain('ARQUEO')
    expect(txt).not.toContain('CONTROL')
    expect(txt).not.toContain('Cajón sin venta')
    expect(txt).not.toContain('CIERRE FORZADO')
    for (const l of txt.split('\n')) expect([...l].length).toBeLessThanOrEqual(48)
  })

  it('cierre forzado: lo marca (sin detalle de quién cerró)', () => {
    const txt = aTexto(
      armarZTurno(
        resumen({ cierreForzado: true, cerradoPor: 'Caro', autorizadoCierrePor: 'Beto' }),
        cab,
        o,
      ),
      48,
    )
    expect(txt).toContain('*** CIERRE FORZADO ***')
    expect(txt).not.toContain('Cerró:')
  })

  it('turno abierto: parcial, sin firma', () => {
    const r = { ...resumen({ estado: 'abierto', cerradoEn: null }), arqueo: [] }
    const txt = aTexto(armarZTurno(r, cab, o), 48)
    expect(txt).toContain('TURNO ABIERTO (parcial)')
    expect(txt).not.toContain('ARQUEO')
    expect(txt).not.toContain('Firma:')
  })

  it('encabezado: razón social de la sede en grande, o el nombre del comercio', () => {
    expect(armarZTurno(resumen(), cab, o)[0]).toMatchObject({ texto: 'Kiosco Demo', grande: true })
    const conSede = armarZTurno(
      resumen(),
      { ...cab, emisor: { razonSocial: 'Medrano SRL', cuit: '20111111112' } },
      o,
    )
    expect(conSede[0]).toMatchObject({ texto: 'Medrano SRL', grande: true })
    const textos = conSede.flatMap((l) => (l.tipo === 'texto' ? [l.texto] : []))
    expect(textos.filter((x) => x.includes('Medrano SRL'))).toHaveLength(1)
    expect(textos.some((x) => x.includes('Kiosco Demo'))).toBe(false)
  })

  it('entra en 32 columnas (58 mm)', () => {
    const txt = aTexto(armarZTurno(resumen(), cab, { ...o, ancho: 32 }), 32)
    for (const l of txt.split('\n')) expect([...l].length).toBeLessThanOrEqual(32)
  })
})

describe('Z diario', () => {
  it('una línea por turno y totales del día; avisa turnos sin cerrar', () => {
    const abierto = {
      ...resumen({
        numero: 4,
        duenio: 'Beto',
        estado: 'abierto',
        cerradoEn: null,
        diferencia: null,
      }),
      arqueo: [],
    }
    const txt = aTexto(armarZDiario([resumen(), abierto], cab, '19/11/2026', o), 48)
    expect(txt).toContain('CIERRE DEL DÍA (Z diario) · 19/11/2026')
    expect(txt).toContain('#3 Ana 08:02-14:00')
    expect(txt).toContain('#4 Beto 08:02-abierto')
    expect(txt).toMatch(/Total vendido\s+\$4\.800,00/)
    expect(txt).toContain('Atención: 1 turno(s) sin cerrar.')
  })
  it('sin turnos', () => {
    expect(aTexto(armarZDiario([], cab, '19/11/2026', o), 48)).toContain('Sin turnos en el día.')
  })
})

describe('comprobante de retiro', () => {
  it('monto, motivo, quién y quién autorizó, con firma', () => {
    const txt = aTexto(
      armarComprobanteMovimiento(
        {
          tipo: 'retiro',
          monto: 250_000,
          motivo: 'pago proveedor',
          empleado: 'Ana',
          autorizadoPor: 'Beto',
          turnoNumero: 3,
          fecha: '2026-11-19T15:00:00.000Z',
        },
        cab,
        o,
      ),
      48,
    )
    expect(txt).toContain('RETIRO DE EFECTIVO')
    expect(txt).toContain('Motivo: pago proveedor')
    expect(txt).toContain('Autorizó: Beto')
    expect(txt).toContain('Firma:')
  })
})
