/**
 * Cash shift rules (PROJECT_SPEC §6.4), pure and shared by the desktop repositories, the UI
 * and (later) the web reports.
 *
 * - Expected cash = opening amount + cash payments (amount applied to the sale, change
 *   already deducted) + cash paid for vales + deposits − withdrawals (including the closing
 *   withdrawal).
 * - The part of a sale left on a vale isn't money: it's not counted at closing.
 * - Closing count is BLIND: the user declares before seeing the expected amounts. Cash is
 *   mandatory; any other medio is optional (not declared → declared = expected, `contado`
 *   false, no difference).
 * - Withdrawals can't exceed the expected cash. The cash left for the next shift can't
 *   exceed the counted cash; the rest is the closing withdrawal (`retiro_cierre`).
 */
import { MEDIOS_PAGO, type MedioPago } from './dominio'
import type { Centavos } from './money'

/** Money medios counted at closing besides cash (a vale is a debt, not money). */
export type MedioNoEfectivo = Exclude<MedioPago, 'efectivo' | 'vale'>
export const MEDIOS_NO_EFECTIVO = MEDIOS_PAGO.filter(
  (m): m is MedioNoEfectivo => m !== 'efectivo' && m !== 'vale',
)

export const TIPOS_MOVIMIENTO_CAJA = ['retiro', 'ingreso', 'retiro_cierre'] as const
export type TipoMovimientoCaja = (typeof TIPOS_MOVIMIENTO_CAJA)[number]

export const MOTIVO_RETIRO_CIERRE = 'cierre de turno'

export interface MovimientoCajaMonto {
  tipo: TipoMovimientoCaja
  monto: Centavos
}

export interface DatosCalculoTurno {
  montoInicial: Centavos
  /** Sum of `venta_pagos.monto` per medio for the shift's completed sales. */
  cobrosPorMedio: Partial<Record<MedioPago, Centavos>>
  /** Payments of vales received in the shift, per medio (money that came in). */
  cobrosVale?: Partial<Record<MedioPago, Centavos>>
  movimientos: readonly MovimientoCajaMonto[]
}

const esMonto = (v: unknown): v is Centavos =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0

export function efectivoCalculado({
  montoInicial,
  cobrosPorMedio,
  cobrosVale = {},
  movimientos,
}: DatosCalculoTurno): Centavos {
  let total = montoInicial + (cobrosPorMedio.efectivo ?? 0) + (cobrosVale.efectivo ?? 0)
  for (const m of movimientos) total += m.tipo === 'ingreso' ? m.monto : -m.monto
  return total
}

/**
 * Expected amount per medio: cash with the drawer movements, the rest = what was charged
 * (sales + vale payments). `vale` = what was left owed (informative, never counted).
 */
export function calculadoPorMedio(datos: DatosCalculoTurno): Record<MedioPago, Centavos> {
  const vale = datos.cobrosVale ?? {}
  const r = Object.fromEntries(
    MEDIOS_PAGO.map((m) => [
      m,
      (datos.cobrosPorMedio[m] ?? 0) + (m === 'vale' ? 0 : (vale[m] ?? 0)),
    ]),
  ) as Record<MedioPago, Centavos>
  r.efectivo = efectivoCalculado(datos)
  return r
}

export interface DeclaracionArqueo {
  /** Counted cash (mandatory). */
  efectivo: Centavos
  /** Other medios: null / missing = not declared (taken as expected). */
  otros?: Partial<Record<MedioNoEfectivo, Centavos | null>>
}

export interface LineaArqueo {
  medio: MedioPago
  calculado: Centavos
  declarado: Centavos
  /** false = not declared by the user (declarado copies calculado). */
  contado: boolean
  diferencia: Centavos
}

export interface ResultadoArqueo {
  lineas: LineaArqueo[]
  /** Sum of (declarado − calculado): negative = missing money. */
  diferencia: Centavos
}

/**
 * Builds the closing count. Lines: cash always, plus every other medio that had sales or
 * was declared. Throws on invalid amounts (the UI validates before).
 */
export function resolverArqueo(
  calculado: Record<MedioPago, Centavos>,
  declaracion: DeclaracionArqueo,
): ResultadoArqueo {
  if (!esMonto(declaracion.efectivo)) throw new RangeError('Efectivo declarado inválido')
  const lineas: LineaArqueo[] = [
    {
      medio: 'efectivo',
      calculado: calculado.efectivo,
      declarado: declaracion.efectivo,
      contado: true,
      diferencia: declaracion.efectivo - calculado.efectivo,
    },
  ]
  for (const medio of MEDIOS_NO_EFECTIVO) {
    const valor = declaracion.otros?.[medio]
    const declarado = valor === undefined || valor === null ? null : valor
    if (declarado !== null && !esMonto(declarado)) {
      throw new RangeError(`Monto declarado inválido (${medio})`)
    }
    if (declarado === null && calculado[medio] === 0) continue
    lineas.push({
      medio,
      calculado: calculado[medio],
      declarado: declarado ?? calculado[medio],
      contado: declarado !== null,
      diferencia: declarado === null ? 0 : declarado - calculado[medio],
    })
  }
  return { lineas, diferencia: lineas.reduce((s, l) => s + l.diferencia, 0) }
}

/** Error message (UI, Spanish) or null. */
export function validarRetiro(monto: Centavos, efectivoDisponible: Centavos): string | null {
  if (!Number.isSafeInteger(monto) || monto <= 0) return 'Ingresá un monto mayor a cero'
  if (monto > efectivoDisponible) {
    return 'No podés retirar más que el efectivo que debería haber en la caja'
  }
  return null
}

/** Error message (UI, Spanish) or null. */
export function validarEfectivoDejado(dejado: Centavos, efectivoContado: Centavos): string | null {
  if (!Number.isSafeInteger(dejado) || dejado < 0) return 'Monto inválido'
  if (dejado > efectivoContado) return 'No puede quedar más efectivo que el que contaste'
  return null
}

/** Cash taken at closing = counted − left for the next shift (0 when nothing is taken). */
export const montoRetiroCierre = (efectivoContado: Centavos, dejado: Centavos): Centavos =>
  Math.max(0, efectivoContado - dejado)

/** monto_inicial − monto_sugerido; 0 when there was no previous shift. */
export const diferenciaApertura = (sugerido: Centavos | null, inicial: Centavos): Centavos =>
  sugerido === null ? 0 : inicial - sugerido

export interface AntiguedadTurno {
  /** The shift was opened on an earlier calendar day (local time). */
  deOtroDia: boolean
  /** "hoy 08:02", "ayer 17:00", "lunes 16/11 17:00". */
  texto: string
}

/**
 * How old an open shift is, for the "Turno de X abierto…" screen: a shift from another day
 * must stand out (someone forgot to close it). `timeZone` is for tests; the app uses the
 * system one.
 */
export function antiguedadTurno(abiertoEn: Date, ahora: Date, timeZone?: string): AntiguedadTurno {
  const opciones = timeZone ? { timeZone } : {}
  const dia = (d: Date) =>
    new Intl.DateTimeFormat('en-CA', { ...opciones, dateStyle: 'short' }).format(d)
  const hora = new Intl.DateTimeFormat('es-AR', {
    ...opciones,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(abiertoEn)
  const diasAtras = Math.round((Date.parse(dia(ahora)) - Date.parse(dia(abiertoEn))) / 86_400_000)
  if (diasAtras <= 0) return { deOtroDia: false, texto: `hoy ${hora}` }
  if (diasAtras === 1) return { deOtroDia: true, texto: `ayer ${hora}` }
  // Built from parts: the separator of es-AR short dates varies between ICU versions.
  const partes = new Intl.DateTimeFormat('es-AR', {
    ...opciones,
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
  }).formatToParts(abiertoEn)
  const parte = (t: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === t)?.value ?? ''
  return {
    deOtroDia: true,
    texto: `${parte('weekday')} ${parte('day')}/${parte('month')} ${hora}`,
  }
}
