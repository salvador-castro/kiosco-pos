import {
  ESTADO_PIN_INICIAL,
  newId,
  puedeIntentarPin,
  resolverIntentoPin,
  type EstadoPinTerminal,
  type Rol,
} from '@kiosco/shared'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Db } from '../proxy'
import { eventosSeguridad, perfiles, pinEstado } from '../schema'
import { enSerie, insertOutbox, iso, type PinService } from './comun'

export interface PerfilSesion {
  id: string
  nombre: string
  rol: Rol
}

/** Active users for the login grid (or the authorization dialog, filtered by role). */
export async function perfilesActivos(db: Db, roles?: readonly Rol[]): Promise<PerfilSesion[]> {
  return db
    .select({ id: perfiles.id, nombre: perfiles.nombre, rol: perfiles.rol })
    .from(perfiles)
    .where(
      and(
        eq(perfiles.activo, true),
        isNull(perfiles.deletedAt),
        roles ? inArray(perfiles.rol, [...roles]) : undefined,
      ),
    )
    .orderBy(asc(sql`lower(${perfiles.nombre})`))
}

export async function estadoPinTerminal(db: Db, terminalId: string): Promise<EstadoPinTerminal> {
  const e = await db.select().from(pinEstado).where(eq(pinEstado.terminalId, terminalId)).get()
  if (!e) return ESTADO_PIN_INICIAL
  return {
    fallosConsecutivos: e.fallosConsecutivos,
    bloqueosConsecutivos: e.bloqueosConsecutivos,
    bloqueadoHasta: e.bloqueadoHasta,
    ultimoIntento: e.ultimoIntento,
  }
}

export type ResultadoPin =
  | { tipo: 'ok'; perfil: PerfilSesion }
  | { tipo: 'fallido'; restantes: number }
  /** This attempt locked the terminal. */
  | { tipo: 'bloqueo'; restanteMs: number }
  /** The terminal was already locked: the PIN wasn't checked. */
  | { tipo: 'bloqueado'; restanteMs: number }

export interface IntentoPin {
  terminalId: string
  perfilId: string
  pin: string
  now?: Date
}

/**
 * Checks a PIN under the per-terminal lockout policy and records the attempt in
 * `eventos_seguridad` (+ outbox) in the same batch as the new lockout state.
 * Login and manager authorization share the same counter.
 */
async function intentarPin(
  db: Db,
  pins: PinService,
  { terminalId, perfilId, pin, now = new Date() }: IntentoPin,
  motivo: 'login' | 'autorizacion',
  rolesPermitidos?: readonly Rol[],
): Promise<ResultadoPin> {
  return enSerie(db, async () => {
    const ms = now.getTime()
    const estado = await estadoPinTerminal(db, terminalId)
    const bloqueado = puedeIntentarPin(estado, ms)
    if (bloqueado) return bloqueado

    const perfil = await db
      .select({ id: perfiles.id, nombre: perfiles.nombre, rol: perfiles.rol })
      .from(perfiles)
      .where(eq(perfiles.id, perfilId))
      .get()
    const rolOk = !!perfil && (!rolesPermitidos || rolesPermitidos.includes(perfil.rol))
    // Rust checks active/not-deleted again and never exposes the hash.
    const pinCorrecto = rolOk && (await pins.verificar(perfilId, pin))

    const r = resolverIntentoPin(estado, pinCorrecto, ms)
    if (r.tipo === 'bloqueado') return r

    const evento = {
      id: newId(),
      terminalId,
      perfilId: perfil ? perfilId : null,
      autorizadoPor: null,
      tipo: r.evento.tipo,
      detalle: { ...r.evento.detalle, motivo },
      ocurridoEn: iso(now),
    } satisfies typeof eventosSeguridad.$inferInsert
    const nuevo = { terminalId, ...r.estado }

    await db.batch([
      db
        .insert(pinEstado)
        .values(nuevo)
        .onConflictDoUpdate({ target: pinEstado.terminalId, set: r.estado }),
      db.insert(eventosSeguridad).values(evento),
      insertOutbox(db, 'eventos_seguridad', evento.id, eventosSeguridad, evento, now),
    ])

    if (r.tipo === 'ok' && perfil) return { tipo: 'ok', perfil }
    if (r.tipo === 'fallido') return { tipo: 'fallido', restantes: r.restantes }
    if (r.tipo === 'bloqueo') return { tipo: 'bloqueo', restanteMs: r.restanteMs }
    throw new Error('Estado de login inesperado')
  })
}

export function intentarLogin(db: Db, pins: PinService, intento: IntentoPin) {
  return intentarPin(db, pins, intento, 'login')
}

export const ROLES_AUTORIZAN: readonly Rol[] = ['admin', 'encargado']

/** "Autorización de encargado": only admin/encargado PINs are accepted. */
export function autorizarEncargado(db: Db, pins: PinService, intento: IntentoPin) {
  return intentarPin(db, pins, intento, 'autorizacion', ROLES_AUTORIZAN)
}
