/**
 * PIN lockout policy, evaluated offline on each caja.
 *
 * - Counting is PER CAJA (not per user): every failed PIN on the caja counts,
 *   whichever perfil was selected, so cycling users doesn't bypass the limit.
 * - After MAX_INTENTOS consecutive failures the caja locks. Lock duration doubles on
 *   each consecutive lock (5, 10, 20, 40, 60 min cap) and resets after a successful login.
 * - Clock rollback protection: if the local clock goes backwards while locked, the lock
 *   stays (we never unlock because of an earlier `now`).
 *
 * Pure functions: the caller persists `EstadoPinCaja` in SQLite and records the
 * returned `evento` in the local `eventos_seguridad` table (synced via outbox).
 */
import type { Rol } from './roles'

export const PIN_MAX_INTENTOS = 5
export const PIN_BLOQUEO_BASE_MS = 5 * 60_000
export const PIN_BLOQUEO_MAX_MS = 60 * 60_000
/** Allowed PIN length per role: admin/encargado need a stronger PIN. */
export const PIN_LARGO: Record<Rol, { min: number; max: number }> = {
  admin: { min: 6, max: 8 },
  duenio: { min: 6, max: 8 },
  encargado: { min: 6, max: 8 },
  cajero: { min: 4, max: 6 },
}

/** Returns an error message (Spanish, for the UI) or null if the PIN format is valid. */
export function validarFormatoPin(rol: Rol, pin: string): string | null {
  const { min, max } = PIN_LARGO[rol]
  if (!/^\d+$/.test(pin)) return 'El PIN solo puede tener números'
  if (pin.length < min || pin.length > max) {
    return min === max
      ? `El PIN debe tener ${min} dígitos`
      : `El PIN debe tener entre ${min} y ${max} dígitos`
  }
  if (/^(\d)\1+$/.test(pin)) return 'El PIN no puede ser un mismo dígito repetido'
  if ('0123456789'.includes(pin) || '9876543210'.includes(pin)) {
    return 'El PIN no puede ser una secuencia (1234…)'
  }
  return null
}

export interface EstadoPinCaja {
  fallosConsecutivos: number
  bloqueosConsecutivos: number
  /** Epoch ms until which the caja is locked, or null. */
  bloqueadoHasta: number | null
  /** Epoch ms of the last attempt, used to detect clock rollback. */
  ultimoIntento: number | null
}

export const TIPOS_EVENTO_SEGURIDAD = [
  // Login / PIN
  'pin_ok',
  'pin_fallido',
  'pin_bloqueo',
  // Cash register audit (who, product, quantity, amount, who authorized)
  'item_quitado',
  'venta_cancelada',
  // A completed sale voided from the register (detalle: venta_id, numero, motivo, total)
  'venta_anulada',
  'precio_modificado',
  'descuento_aplicado',
  // User management (perfil_id = who did it; detalle.usuario_id = affected user)
  'usuario_alta',
  'usuario_rol_cambiado',
  'usuario_desactivado',
  'usuario_reactivado',
  'pin_reseteado',
  // Settings and printing (detalle: clave + valor_anterior / valor_nuevo; venta_id)
  'ajuste_modificado',
  'cajon_abierto_manual',
  'ticket_reimpreso',
  // Multi-sede (detalle: caja/sede anterior y nueva; sedes anteriores y nuevas)
  'caja_vinculada',
  'usuario_sedes_cambiadas',
  // Catalog: an encargado's product reviewed by a dueño/admin
  'producto_revisado',
  // Shifts (detalle: turno owner, who closed, amounts)
  'turno_cierre_forzado',
  'retiro_autorizado',
] as const

export type TipoEventoSeguridad = (typeof TIPOS_EVENTO_SEGURIDAD)[number]

export interface EventoPin {
  tipo: TipoEventoSeguridad
  detalle: Record<string, number | string | null>
}

export const ESTADO_PIN_INICIAL: EstadoPinCaja = {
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

export function verificarBloqueo(estado: EstadoPinCaja, now: number): VerificacionBloqueo {
  if (estado.bloqueadoHasta === null) return { bloqueado: false, restanteMs: 0 }
  // Clock went backwards (before the last attempt): keep the full lock.
  if (estado.ultimoIntento !== null && now < estado.ultimoIntento) {
    return { bloqueado: true, restanteMs: estado.bloqueadoHasta - estado.ultimoIntento }
  }
  const restanteMs = estado.bloqueadoHasta - now
  return restanteMs > 0 ? { bloqueado: true, restanteMs } : { bloqueado: false, restanteMs: 0 }
}

export function registrarFallo(
  estado: EstadoPinCaja,
  now: number,
): { estado: EstadoPinCaja; evento: EventoPin } {
  if (verificarBloqueo(estado, now).bloqueado) {
    throw new Error('La caja está bloqueada: no se deben validar PINs')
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
  estado: EstadoPinCaja,
  now: number,
): { estado: EstadoPinCaja; evento: EventoPin } {
  return {
    estado: { ...ESTADO_PIN_INICIAL, ultimoIntento: now },
    evento: { tipo: 'pin_ok', detalle: { fallos_previos: estado.fallosConsecutivos } },
  }
}

export type ResultadoIntentoPin =
  | { tipo: 'bloqueado'; restanteMs: number }
  | { tipo: 'ok'; estado: EstadoPinCaja; evento: EventoPin }
  | { tipo: 'fallido'; estado: EstadoPinCaja; evento: EventoPin; restantes: number }
  | { tipo: 'bloqueo'; estado: EstadoPinCaja; evento: EventoPin; restanteMs: number }

/** Must be checked BEFORE verifying the PIN: a locked caja never runs the hash check. */
export function puedeIntentarPin(
  estado: EstadoPinCaja,
  now: number,
): Extract<ResultadoIntentoPin, { tipo: 'bloqueado' }> | null {
  const v = verificarBloqueo(estado, now)
  return v.bloqueado ? { tipo: 'bloqueado', restanteMs: v.restanteMs } : null
}

/**
 * Login flow on top of the lockout rules: given whether the PIN matched, returns the new
 * caja state and the event to persist (both in the same db batch).
 */
export function resolverIntentoPin(
  estado: EstadoPinCaja,
  pinCorrecto: boolean,
  now: number,
): ResultadoIntentoPin {
  const bloqueado = puedeIntentarPin(estado, now)
  if (bloqueado) return bloqueado
  if (pinCorrecto) return { tipo: 'ok', ...registrarExito(estado, now) }
  const r = registrarFallo(estado, now)
  if (r.estado.bloqueadoHasta !== null) {
    return { tipo: 'bloqueo', ...r, restanteMs: r.estado.bloqueadoHasta - now }
  }
  return { tipo: 'fallido', ...r, restantes: PIN_MAX_INTENTOS - r.estado.fallosConsecutivos }
}

/** Countdown text for the lock screen: `4:59`, `59:00`. Rounds up so it never shows 0:00. */
export function formatRestante(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const min = Math.floor(total / 60)
  const seg = total % 60
  return `${min}:${String(seg).padStart(2, '0')}`
}

/**
 * Stored in a caja for a user without a PIN (panel only): not a bcrypt hash, so it never
 * verifies, and the login screen doesn't list that user.
 */
export const SIN_PIN = '!'
