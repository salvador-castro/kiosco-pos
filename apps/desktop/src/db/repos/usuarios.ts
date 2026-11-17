import {
  cambioRolRequierePin,
  newId,
  pinResetSchema,
  sedesParaRol,
  usuarioAltaSchema,
  usuarioEdicionSchema,
  validarCambioUsuario,
  validarGestionSobreUsuario,
  type PinResetInput,
  type Rol,
  type UsuarioAltaInput,
  type UsuarioEdicionInput,
} from '@kiosco/shared'
import { and, asc, count, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import type { Db } from '../proxy'
import { perfiles, perfilSedes, sedes } from '../schema'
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
  /** Assigned sedes (empty for admin/dueño: they access every sede). */
  sedes: string[]
}

const vivos = isNull(perfiles.deletedAt)

export async function listarUsuarios(db: Db): Promise<Usuario[]> {
  const [usuarios, asignaciones] = await Promise.all([
    db
      .select({
        id: perfiles.id,
        nombre: perfiles.nombre,
        rol: perfiles.rol,
        activo: perfiles.activo,
        createdAt: perfiles.createdAt,
      })
      .from(perfiles)
      .where(vivos)
      .orderBy(sql`${perfiles.activo} desc`, asc(sql`lower(${perfiles.nombre})`)),
    db
      .select({ perfilId: perfilSedes.perfilId, sedeId: perfilSedes.sedeId })
      .from(perfilSedes)
      .where(isNull(perfilSedes.deletedAt)),
  ])
  return usuarios.map((u) => ({
    ...u,
    sedes: asignaciones.filter((a) => a.perfilId === u.id).map((a) => a.sedeId),
  }))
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

/** Every assigned sede must exist and be active. */
async function verificarSedes(db: Db, ids: string[]) {
  if (ids.length === 0) return
  const filas = await db
    .select({ id: sedes.id })
    .from(sedes)
    .where(and(inArray(sedes.id, ids), isNull(sedes.deletedAt), eq(sedes.activa, true)))
  if (filas.length !== ids.length) throw new ErrorNegocio('Alguna de las sedes elegidas no existe')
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

/** The dueño manages everyone except admins; checked against the DB role. */
async function exigirGestion(db: Db, actor: Actor, objetivoRol: Rol | null, rolNuevo: Rol | null) {
  const rol = await exigirPermiso(db, actor, 'usuarios.gestionar')
  const error = validarGestionSobreUsuario(rol, objetivoRol, rolNuevo)
  if (error) throw new ErrorNegocio(error)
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

/** perfil_sedes diff: soft-delete removed sedes, insert new ones (with outbox). */
async function cambiosDeSedes(db: Db, perfilId: string, nuevas: string[], now: Date) {
  const actuales = await db
    .select()
    .from(perfilSedes)
    .where(and(eq(perfilSedes.perfilId, perfilId), isNull(perfilSedes.deletedAt)))
  const quitar = actuales.filter((a) => !nuevas.includes(a.sedeId))
  const agregar = nuevas.filter((s) => !actuales.some((a) => a.sedeId === s))
  const ops = [
    ...quitar.flatMap((a) => {
      const fila = { ...a, deletedAt: iso(now), updatedAt: iso(now), version: a.version + 1 }
      return [
        db.update(perfilSedes).set(fila).where(eq(perfilSedes.id, a.id)),
        insertOutbox(db, 'perfil_sedes', a.id, perfilSedes, fila, now),
      ]
    }),
    ...agregar.flatMap((sedeId) => {
      const fila = { id: newId(), perfilId, sedeId, ...metaAlta(now) }
      return [
        db.insert(perfilSedes).values(fila),
        insertOutbox(db, 'perfil_sedes', fila.id, perfilSedes, fila, now),
      ]
    }),
  ]
  return {
    ops,
    cambio: quitar.length + agregar.length > 0,
    anteriores: actuales.map((a) => a.sedeId),
  }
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
    const datos = usuarioAltaSchema.parse(input)
    await exigirGestion(db, actor, null, datos.rol)
    await nombreEnUso(db, datos.nombre)
    const sedesAsignadas = sedesParaRol(datos.rol, datos.sedes)
    await verificarSedes(db, sedesAsignadas)
    const perfil = {
      id: newId(),
      userId: null,
      nombre: datos.nombre,
      rol: datos.rol,
      pinHash: await pins.hash(datos.pin),
      activo: true,
      ...metaAlta(now),
    } satisfies typeof perfiles.$inferInsert
    const filasSedes = sedesAsignadas.map((sedeId) => ({
      id: newId(),
      perfilId: perfil.id,
      sedeId,
      ...metaAlta(now),
    }))
    await db.batch([
      db.insert(perfiles).values(perfil),
      insertOutbox(db, 'perfiles', perfil.id, perfiles, perfil, now),
      ...filasSedes.flatMap((f) => [
        db.insert(perfilSedes).values(f),
        insertOutbox(db, 'perfil_sedes', f.id, perfilSedes, f, now),
      ]),
      ...insertEvento(
        db,
        actor,
        'usuario_alta',
        {
          usuario_id: perfil.id,
          nombre: perfil.nombre,
          rol: perfil.rol,
          sedes: JSON.stringify(sedesAsignadas),
        },
        now,
      ),
    ])
    return { id: perfil.id, nombre: perfil.nombre, rol: perfil.rol }
  })
}

/**
 * Name, role and sedes. A role whose minimum PIN length is higher than the current one
 * requires a new PIN in the same operation (`pin`).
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
    const datos = usuarioEdicionSchema.parse(input)
    const anterior = await obtener(db, id)
    await exigirGestion(db, actor, anterior.rol, datos.rol)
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
    const sedesAsignadas = sedesParaRol(datos.rol, datos.sedes)
    await verificarSedes(db, sedesAsignadas)
    const sedes = await cambiosDeSedes(db, id, sedesAsignadas, now)

    const base = { usuario_id: id, nombre: datos.nombre }
    await db.batch([
      ...guardar(
        db,
        anterior,
        { nombre: datos.nombre, rol: datos.rol, ...(pin ? { pinHash: await pins.hash(pin) } : {}) },
        now,
      ),
      ...sedes.ops,
      ...(cambiaRol
        ? insertEvento(
            db,
            actor,
            'usuario_rol_cambiado',
            { ...base, rol_anterior: anterior.rol, rol_nuevo: datos.rol },
            now,
          )
        : []),
      ...(sedes.cambio
        ? insertEvento(
            db,
            actor,
            'usuario_sedes_cambiadas',
            {
              ...base,
              sedes_anteriores: JSON.stringify(sedes.anteriores.sort()),
              sedes_nuevas: JSON.stringify(sedesAsignadas),
            },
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
    const anterior = await obtener(db, id)
    await exigirGestion(db, actor, anterior.rol, null)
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
    const anterior = await obtener(db, id)
    await exigirGestion(db, actor, anterior.rol, null)
    const { pin } = pinResetSchema(anterior.rol).parse(input)
    await db.batch([
      ...guardar(db, anterior, { pinHash: await pins.hash(pin) }, now),
      ...insertEvento(db, actor, 'pin_reseteado', { usuario_id: id, nombre: anterior.nombre }, now),
    ])
  })
}
