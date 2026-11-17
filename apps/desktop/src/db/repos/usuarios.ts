import {
  cambioRolRequierePin,
  newId,
  pinResetSchema,
  usuarioAltaSchema,
  usuarioEdicionSchema,
  validarCambioUsuario,
  type PinResetInput,
  type Rol,
  type UsuarioAltaInput,
  type UsuarioEdicionInput,
} from '@kiosco/shared'
import { and, asc, count, eq, isNull, ne, sql } from 'drizzle-orm'
import type { Db } from '../proxy'
import { perfiles } from '../schema'
import {
  enSerie,
  ErrorNegocio,
  exigirPermiso,
  insertEvento,
  insertOutbox,
  iso,
  metaAlta,
  type Actor,
  type PinService,
} from './comun'

export interface Usuario {
  id: string
  nombre: string
  rol: Rol
  activo: boolean
  createdAt: string
}

const vivos = isNull(perfiles.deletedAt)

export function listarUsuarios(db: Db): Promise<Usuario[]> {
  return db
    .select({
      id: perfiles.id,
      nombre: perfiles.nombre,
      rol: perfiles.rol,
      activo: perfiles.activo,
      createdAt: perfiles.createdAt,
    })
    .from(perfiles)
    .where(vivos)
    .orderBy(sql`${perfiles.activo} desc`, asc(sql`lower(${perfiles.nombre})`))
}

async function nombreEnUso(db: Db, nombre: string, exceptoId?: string) {
  const fila = await db
    .select({ id: perfiles.id })
    .from(perfiles)
    .where(
      and(
        vivos,
        sql`lower(${perfiles.nombre}) = lower(${nombre})`,
        exceptoId ? ne(perfiles.id, exceptoId) : undefined,
      ),
    )
    .get()
  if (fila) throw new ErrorNegocio(`Ya existe un usuario llamado "${nombre}"`)
}

async function adminsActivos(db: Db): Promise<number> {
  const r = await db
    .select({ n: count() })
    .from(perfiles)
    .where(and(vivos, eq(perfiles.activo, true), eq(perfiles.rol, 'admin')))
    .get()
  return r?.n ?? 0
}

async function obtener(db: Db, id: string) {
  const p = await db
    .select()
    .from(perfiles)
    .where(and(eq(perfiles.id, id), vivos))
    .get()
  if (!p) throw new ErrorNegocio('El usuario no existe')
  return p
}

type Perfil = typeof perfiles.$inferSelect

/** Full-row update + outbox snapshot (version bump). */
function guardar(db: Db, anterior: Perfil, cambios: Partial<Perfil>, now: Date) {
  const fila = { ...anterior, ...cambios, updatedAt: iso(now), version: anterior.version + 1 }
  return [
    db.update(perfiles).set(fila).where(eq(perfiles.id, anterior.id)),
    insertOutbox(db, 'perfiles', fila.id, perfiles, fila, now),
  ] as const
}

/**
 * All user management runs serialized (same queue as PIN attempts) so two changes can't
 * both pass the "last admin" check.
 */
export function crearUsuario(
  db: Db,
  pins: PinService,
  actor: Actor,
  input: UsuarioAltaInput,
  now = new Date(),
) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'usuarios.gestionar')
    const datos = usuarioAltaSchema.parse(input)
    await nombreEnUso(db, datos.nombre)
    const perfil = {
      id: newId(),
      userId: null,
      nombre: datos.nombre,
      rol: datos.rol,
      pinHash: await pins.hash(datos.pin),
      activo: true,
      ...metaAlta(now),
    } satisfies typeof perfiles.$inferInsert
    await db.batch([
      db.insert(perfiles).values(perfil),
      insertOutbox(db, 'perfiles', perfil.id, perfiles, perfil, now),
      ...insertEvento(
        db,
        actor,
        'usuario_alta',
        { usuario_id: perfil.id, nombre: perfil.nombre, rol: perfil.rol },
        now,
      ),
    ])
    return { id: perfil.id, nombre: perfil.nombre, rol: perfil.rol }
  })
}

/**
 * Name and role. A role whose minimum PIN length is higher than the current one requires
 * a new PIN in the same operation (`pin`).
 */
export function actualizarUsuario(
  db: Db,
  pins: PinService,
  actor: Actor,
  id: string,
  input: UsuarioEdicionInput & { pin?: PinResetInput },
  now = new Date(),
) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'usuarios.gestionar')
    const datos = usuarioEdicionSchema.parse(input)
    const anterior = await obtener(db, id)
    await nombreEnUso(db, datos.nombre, id)

    const error = validarCambioUsuario(
      actor.perfilId,
      anterior,
      { rol: datos.rol },
      await adminsActivos(db),
    )
    if (error) throw new ErrorNegocio(error)

    const cambiaRol = datos.rol !== anterior.rol
    if (cambiaRol && cambioRolRequierePin(anterior.rol, datos.rol) && !input.pin) {
      throw new ErrorNegocio('Para pasar a este rol hace falta un PIN nuevo (más largo)')
    }
    const pin = input.pin ? pinResetSchema(datos.rol).parse(input.pin).pin : null

    const base = { usuario_id: id, nombre: datos.nombre }
    await db.batch([
      ...guardar(
        db,
        anterior,
        { nombre: datos.nombre, rol: datos.rol, ...(pin ? { pinHash: await pins.hash(pin) } : {}) },
        now,
      ),
      ...(cambiaRol
        ? insertEvento(
            db,
            actor,
            'usuario_rol_cambiado',
            { ...base, rol_anterior: anterior.rol, rol_nuevo: datos.rol },
            now,
          )
        : []),
      ...(pin ? insertEvento(db, actor, 'pin_reseteado', base, now) : []),
    ])
  })
}

export function setUsuarioActivo(
  db: Db,
  actor: Actor,
  id: string,
  activo: boolean,
  now = new Date(),
) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'usuarios.gestionar')
    const anterior = await obtener(db, id)
    if (anterior.activo === activo) return
    const error = validarCambioUsuario(
      actor.perfilId,
      anterior,
      { activo },
      await adminsActivos(db),
    )
    if (error) throw new ErrorNegocio(error)
    await db.batch([
      ...guardar(db, anterior, { activo }, now),
      ...insertEvento(
        db,
        actor,
        activo ? 'usuario_reactivado' : 'usuario_desactivado',
        { usuario_id: id, nombre: anterior.nombre, rol: anterior.rol },
        now,
      ),
    ])
  })
}

export function resetearPin(
  db: Db,
  pins: PinService,
  actor: Actor,
  id: string,
  input: PinResetInput,
  now = new Date(),
) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'usuarios.gestionar')
    const anterior = await obtener(db, id)
    const { pin } = pinResetSchema(anterior.rol).parse(input)
    await db.batch([
      ...guardar(db, anterior, { pinHash: await pins.hash(pin) }, now),
      ...insertEvento(db, actor, 'pin_reseteado', { usuario_id: id, nombre: anterior.nombre }, now),
    ])
  })
}
