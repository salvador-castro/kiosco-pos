import {
  accedeASede,
  ESTADO_PIN_INICIAL,
  puedeIntentarPin,
  resolverIntentoPin,
  ROLES_TODAS_LAS_SEDES,
  SIN_PIN,
  type EstadoPinCaja,
  type Rol,
} from '@kiosco/shared'
import { and, asc, eq, exists, inArray, isNull, ne, or, sql } from 'drizzle-orm'
import type { Db } from '../proxy'
import { perfiles, perfilSedes, pinEstado } from '../schema'
import { enSerie, insertEvento, sedesDePerfil, type PinService } from './comun'

export interface PerfilSesion {
  id: string
  nombre: string
  rol: Rol
}

/**
 * Active users who can log in on a caja of `sedeId`: admin and dueño always, encargado and
 * cajero only if assigned to that sede. `roles` narrows it (manager authorization dialog).
 */
export async function perfilesActivos(
  db: Db,
  sedeId: string,
  roles?: readonly Rol[],
): Promise<PerfilSesion[]> {
  return db
    .select({ id: perfiles.id, nombre: perfiles.nombre, rol: perfiles.rol })
    .from(perfiles)
    .where(
      and(
        eq(perfiles.activo, true),
        isNull(perfiles.deletedAt),
        ne(perfiles.pinHash, SIN_PIN),
        roles ? inArray(perfiles.rol, [...roles]) : undefined,
        or(
          inArray(perfiles.rol, [...ROLES_TODAS_LAS_SEDES]),
          exists(
            db
              .select({ x: sql`1` })
              .from(perfilSedes)
              .where(
                and(
                  eq(perfilSedes.perfilId, perfiles.id),
                  eq(perfilSedes.sedeId, sedeId),
                  isNull(perfilSedes.deletedAt),
                ),
              ),
          ),
        ),
      ),
    )
    .orderBy(asc(sql`lower(${perfiles.nombre})`))
}

export async function estadoPinCaja(db: Db, cajaId: string): Promise<EstadoPinCaja> {
  const e = await db.select().from(pinEstado).where(eq(pinEstado.cajaId, cajaId)).get()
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
  /** This attempt locked the caja. */
  | { tipo: 'bloqueo'; restanteMs: number }
  /** The caja was already locked: the PIN wasn't checked. */
  | { tipo: 'bloqueado'; restanteMs: number }

export interface IntentoPin {
  cajaId: string
  sedeId: string
  perfilId: string
  pin: string
  now?: Date
}

/**
 * Checks a PIN under the per-caja lockout policy and records the attempt in
 * `eventos_seguridad` (+ outbox) in the same batch as the new lockout state.
 * Login and manager authorization share the same counter. A perfil without access to the
 * caja's sede counts as a failed attempt (it can't be picked in the UI anyway).
 */
async function intentarPin(
  db: Db,
  pins: PinService,
  { cajaId, sedeId, perfilId, pin, now = new Date() }: IntentoPin,
  motivo: 'login' | 'autorizacion',
  rolesPermitidos?: readonly Rol[],
): Promise<ResultadoPin> {
  return enSerie(db, async () => {
    const ms = now.getTime()
    const estado = await estadoPinCaja(db, cajaId)
    const bloqueado = puedeIntentarPin(estado, ms)
    if (bloqueado) return bloqueado

    const perfil = await db
      .select({
        id: perfiles.id,
        nombre: perfiles.nombre,
        rol: perfiles.rol,
        activo: perfiles.activo,
      })
      .from(perfiles)
      .where(and(eq(perfiles.id, perfilId), isNull(perfiles.deletedAt)))
      .get()
    const habilitado =
      !!perfil &&
      (!rolesPermitidos || rolesPermitidos.includes(perfil.rol)) &&
      accedeASede(perfil, sedeId, await sedesDePerfil(db, perfil.id))
    // Rust checks active/not-deleted again and never exposes the hash.
    const pinCorrecto = habilitado && (await pins.verificar(perfilId, pin))

    const r = resolverIntentoPin(estado, pinCorrecto, ms)
    if (r.tipo === 'bloqueado') return r

    const actor = { perfilId: perfil ? perfilId : null, cajaId, sedeId }
    const [insertar, outbox] = insertEvento(
      db,
      actor,
      r.evento.tipo,
      { ...r.evento.detalle, motivo },
      now,
    )
    await db.batch([
      db
        .insert(pinEstado)
        .values({ cajaId, ...r.estado })
        .onConflictDoUpdate({ target: pinEstado.cajaId, set: r.estado }),
      insertar,
      outbox,
    ])

    if (r.tipo === 'ok' && perfil) {
      return { tipo: 'ok', perfil: { id: perfil.id, nombre: perfil.nombre, rol: perfil.rol } }
    }
    if (r.tipo === 'fallido') return { tipo: 'fallido', restantes: r.restantes }
    if (r.tipo === 'bloqueo') return { tipo: 'bloqueo', restanteMs: r.restanteMs }
    throw new Error('Estado de login inesperado')
  })
}

export function intentarLogin(db: Db, pins: PinService, intento: IntentoPin) {
  return intentarPin(db, pins, intento, 'login')
}

export const ROLES_AUTORIZAN: readonly Rol[] = ['admin', 'duenio', 'encargado']

/** "Autorización de encargado": only admin/dueño/encargado PINs of this sede are accepted. */
export function autorizarEncargado(db: Db, pins: PinService, intento: IntentoPin) {
  return intentarPin(db, pins, intento, 'autorizacion', ROLES_AUTORIZAN)
}
