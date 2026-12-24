import {
  accedeASede,
  can,
  newId,
  type Permiso,
  type Rol,
  type TipoEventoSeguridad,
} from '@kiosco/shared'
import { and, eq, getTableColumns, isNull, sql } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'
import type { Db } from '../proxy'
import { eventosSeguridad, outbox, perfiles, perfilSedes } from '../schema'

/** ISO-8601 UTC with milliseconds, the format of every SQLite timestamp. */
export const iso = (d: Date) => d.toISOString()

/** Hashing/verification lives in Rust (`pin_hash`, `pin_verificar`); injected for tests. */
export interface PinService {
  hash(pin: string): Promise<string>
  /** True only if the perfil is active and the PIN matches its stored hash. */
  verificar(perfilId: string, pin: string): Promise<boolean>
}

/** Drizzle-style values (camelCase) → row keyed by SQL column names (snake_case). */
export function filaSql<T extends SQLiteTable>(
  table: T,
  values: Partial<T['$inferInsert']>,
): Record<string, unknown> {
  const fila: Record<string, unknown> = {}
  for (const [key, col] of Object.entries(getTableColumns(table))) {
    if (key in values) fila[col.name] = (values as Record<string, unknown>)[key]
  }
  return fila
}

/** Outbox insert for a full-row snapshot. Must go in the SAME batch as the write. */
export function insertOutbox<T extends SQLiteTable>(
  db: Db,
  tabla: string,
  entidadId: string,
  table: T,
  values: T['$inferInsert'],
  now: Date,
) {
  return db.insert(outbox).values({
    id: newId(),
    tabla,
    entidadId,
    payload: filaSql(table, values),
    createdAt: iso(now),
  })
}

/**
 * Serializes async critical sections per key (read state → verify → write), so two PIN
 * attempts fired at once can't both read the same lockout state.
 */
const colas = new WeakMap<object, Promise<unknown>>()
export function enSerie<T>(clave: object, fn: () => Promise<T>): Promise<T> {
  const previa = colas.get(clave) ?? Promise.resolve()
  const actual = previa.then(fn, fn)
  colas.set(
    clave,
    actual.catch(() => undefined),
  )
  return actual
}

/** Who performs a write: the logged-in perfil on this PC's caja (and its sede). */
export interface Actor {
  perfilId: string
  cajaId: string
  sedeId: string
}

/** Domain error with a message meant for the UI (Spanish). */
export class ErrorNegocio extends Error {
  override name = 'ErrorNegocio'
}

/** Sedes assigned to a perfil (empty for admin/dueño, who access every sede). */
export async function sedesDePerfil(db: Db, perfilId: string): Promise<string[]> {
  const filas = await db
    .select({ sedeId: perfilSedes.sedeId })
    .from(perfilSedes)
    .where(and(eq(perfilSedes.perfilId, perfilId), isNull(perfilSedes.deletedAt)))
  return filas.map((f) => f.sedeId)
}

/**
 * Re-checks the permission against the DB (the session in memory could be stale, e.g. a
 * user deactivated, demoted or unassigned from the sede while logged in), including
 * access to `sedeId` (the actor's sede by default). Returns the actor's current role.
 */
export async function exigirPermiso(
  db: Db,
  actor: Actor,
  permiso: Permiso,
  sedeId: string = actor.sedeId,
): Promise<Rol> {
  const p = await db
    .select({ rol: perfiles.rol, activo: perfiles.activo })
    .from(perfiles)
    .where(and(eq(perfiles.id, actor.perfilId), isNull(perfiles.deletedAt)))
    .get()
  if (!p || !can(p, permiso)) throw new ErrorNegocio('No tenés permiso para hacer esto')
  if (!accedeASede(p, sedeId, await sedesDePerfil(db, actor.perfilId))) {
    throw new ErrorNegocio('No tenés acceso a esa sede')
  }
  return p.rol
}

/** Security event + its outbox row (append to the same batch as the change). */
export function insertEvento(
  db: Db,
  /** `perfilId` null only for PIN attempts on a perfil that doesn't exist. */
  actor: Omit<Actor, 'perfilId'> & { perfilId: string | null },
  tipo: TipoEventoSeguridad,
  detalle: Record<string, string | number | boolean | null>,
  now: Date,
  autorizadoPor: string | null = null,
  turnoId: string | null = null,
) {
  const evento = {
    id: newId(),
    sedeId: actor.sedeId,
    cajaId: actor.cajaId,
    turnoId,
    perfilId: actor.perfilId,
    autorizadoPor,
    tipo,
    detalle,
    ocurridoEn: iso(now),
  } satisfies typeof eventosSeguridad.$inferInsert
  return [
    db.insert(eventosSeguridad).values(evento),
    insertOutbox(db, 'eventos_seguridad', evento.id, eventosSeguridad, evento, now),
  ] as const
}

/** Columns every synced row gets on creation. */
export const metaAlta = (now: Date) => ({
  createdAt: iso(now),
  updatedAt: iso(now),
  deletedAt: null,
  version: 1,
})

/** sync_state keys holding the server's highest shift / sale number of this caja. */
export const CLAVE_ULTIMO_SERVIDOR = {
  turnos: 'ultimo_turno_servidor',
  ventas: 'ultima_venta_servidor',
} as const

/**
 * Next shift or sale number of a caja: after the local ones and after the ones the server
 * already has (a PC that replaced another one starts with an empty base).
 */
export async function siguienteNumero(
  db: Db,
  tabla: keyof typeof CLAVE_ULTIMO_SERVIDOR,
  cajaId: string,
): Promise<number> {
  const r = await db.get<[number]>(sql`
    select max(
      coalesce((select max(numero) from ${sql.identifier(tabla)} where caja_id = ${cajaId}), 0),
      coalesce((select cast(valor as integer) from sync_state where clave = ${CLAVE_ULTIMO_SERVIDOR[tabla]}), 0)
    ) + 1`)
  return r?.[0] ?? 1
}
