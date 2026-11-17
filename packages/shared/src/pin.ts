/**
 * PIN lockout policy, evaluated offline on each terminal.
 *
 * - Counting is PER TERMINAL (not per user): every failed PIN on the terminal counts,
 *   whichever perfil was selected, so cycling users doesn't bypass the limit.
 * - After MAX_INTENTOS consecutive failures the terminal locks. Lock duration doubles on
 *   each consecutive lock (5, 10, 20, 40, 60 min cap) and resets after a successful login.
 * - Clock rollback protection: if the local clock goes backwards while locked, the lock
 *   stays (we never unlock because of an earlier `now`).
 *
 * Pure functions: the caller persists `EstadoPinTerminal` in SQLite and records the
 * returned `evento` in the local `eventos_seguridad` table (synced via outbox).
 */

export const PIN_MAX_INTENTOS = 5
export const PIN_BLOQUEO_BASE_MS = 5 * 60_000
export const PIN_BLOQUEO_MAX_MS = 60 * 60_000
export const PIN_REGEX = /^\d{4,6}$/

export interface EstadoPinTerminal {
  fallosConsecutivos: number
  bloqueosConsecutivos: number
  /** Epoch ms until which the terminal is locked, or null. */
  bloqueadoHasta: number | null
  /** Epoch ms of the last attempt, used to detect clock rollback. */
  ultimoIntento: number | null
}

export type TipoEventoSeguridad = 'pin_ok' | 'pin_fallido' | 'pin_bloqueo'

export interface EventoPin {
  tipo: TipoEventoSeguridad
  detalle: Record<string, number | string | null>
}

export const ESTADO_PIN_INICIAL: EstadoPinTerminal = {
  fallosConsecutivos: 0,
  bloqueosConsecutivos: 0,
  bloqueadoHasta: null,
  ultimoIntento: null,
}

export function duracionBloqueoMs(bloqueoNumero: number): number {
  const factor = 2 ** Math.max(0, bloqueoNumero - 1)
  return Math.min(PIN_BLOQUEO_BASE_MS * factor, PIN_BLOQUEO_MAX_MS)
}

export interface VerificacionBloqueo {
  bloqueado: boolean
  restanteMs: number
}

export function verificarBloqueo(estado: EstadoPinTerminal, now: number): VerificacionBloqueo {
  if (estado.bloqueadoHasta === null) return { bloqueado: false, restanteMs: 0 }
  // Clock went backwards (before the last attempt): keep the full lock.
  if (estado.ultimoIntento !== null && now < estado.ultimoIntento) {
    return { bloqueado: true, restanteMs: estado.bloqueadoHasta - estado.ultimoIntento }
  }
  const restanteMs = estado.bloqueadoHasta - now
  return restanteMs > 0 ? { bloqueado: true, restanteMs } : { bloqueado: false, restanteMs: 0 }
}

export function registrarFallo(
  estado: EstadoPinTerminal,
  now: number,
): { estado: EstadoPinTerminal; evento: EventoPin } {
  if (verificarBloqueo(estado, now).bloqueado) {
    throw new Error('La terminal está bloqueada: no se deben validar PINs')
  }
  const fallos = estado.fallosConsecutivos + 1
  if (fallos < PIN_MAX_INTENTOS) {
    return {
      estado: { ...estado, fallosConsecutivos: fallos, bloqueadoHasta: null, ultimoIntento: now },
      evento: {
        tipo: 'pin_fallido',
        detalle: { fallos_consecutivos: fallos, restantes: PIN_MAX_INTENTOS - fallos },
      },
    }
  }
  const bloqueos = estado.bloqueosConsecutivos + 1
  const duracion = duracionBloqueoMs(bloqueos)
  const hasta = now + duracion
  return {
    estado: {
      fallosConsecutivos: 0,
      bloqueosConsecutivos: bloqueos,
      bloqueadoHasta: hasta,
      ultimoIntento: now,
    },
    evento: {
      tipo: 'pin_bloqueo',
      detalle: {
        fallos_consecutivos: fallos,
        bloqueo_numero: bloqueos,
        duracion_s: duracion / 1000,
        bloqueado_hasta: new Date(hasta).toISOString(),
      },
    },
  }
}

export function registrarExito(
  estado: EstadoPinTerminal,
  now: number,
): { estado: EstadoPinTerminal; evento: EventoPin } {
  return {
    estado: { ...ESTADO_PIN_INICIAL, ultimoIntento: now },
    evento: { tipo: 'pin_ok', detalle: { fallos_previos: estado.fallosConsecutivos } },
  }
}
