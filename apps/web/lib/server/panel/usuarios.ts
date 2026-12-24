/**
 * Panel → Usuarios: who has access (panel and cajas), their role and sedes. From here a
 * user is created, deactivated or reactivated, their sedes change and their PIN is reset.
 * The PIN travels over HTTPS and is hashed here with bcrypt (cost 10, the same the caja
 * uses), so the stored hash verifies on the caja; it is never kept in clear. Same rules as
 * the caja: only an admin manages admins, nobody deactivates themselves, and an active
 * admin always remains.
 */
import {
  pinResetSchema,
  ROLES_TODAS_LAS_SEDES,
  sedesParaRol,
  usuarioAltaSchema,
  validarCambioUsuario,
  validarGestionSobreUsuario,
  type Rol,
} from '@kiosco/shared'
import bcrypt from 'bcryptjs'
import { and, asc, count, eq, inArray, isNull, sql } from 'drizzle-orm'
import { ApiError } from '../auth'
import { eventosPanel, perfiles, perfilSedes, sedes, sesiones } from '../db/schema'
import type { DbLike } from '../db/tipo'
import type { Actor } from './sedes'

/** bcrypt cost that matches the caja's Rust hasher (PIN_COSTO), so the hash verifies there. */
const PIN_COSTO = 10

export type ActorConRol = Actor & { rol: Rol }

export async function listarUsuariosPanel(db: DbLike, comercioId: string) {
  const filas = await db
    .select({
      id: perfiles.id,
      nombre: perfiles.nombre,
      email: perfiles.email,
      rol: perfiles.rol,
      activo: perfiles.activo,
      pinHash: perfiles.pinHash,
    })
    .from(perfiles)
    .where(and(eq(perfiles.comercioId, comercioId), isNull(perfiles.deletedAt)))
    .orderBy(asc(perfiles.nombre))
  const asignadas = await db
    .select({ perfilId: perfilSedes.perfilId, sedeId: sedes.id, nombre: sedes.nombre })
    .from(perfilSedes)
    .innerJoin(sedes, and(eq(sedes.comercioId, comercioId), eq(sedes.id, perfilSedes.sedeId)))
    .where(and(eq(perfilSedes.comercioId, comercioId), isNull(perfilSedes.deletedAt)))
    .orderBy(asc(sedes.nombre))
  return filas.map(({ pinHash, ...u }) => ({
    ...u,
    tienePin: !!pinHash,
    todasLasSedes: ROLES_TODAS_LAS_SEDES.includes(u.rol),
    sedes: asignadas
      .filter((a) => a.perfilId === u.id)
      .map((a) => ({ id: a.sedeId, nombre: a.nombre })),
  }))
}

async function objetivo(db: DbLike, actor: ActorConRol, id: string) {
  const [u] = await db
    .select()
    .from(perfiles)
    .where(
      and(
        eq(perfiles.comercioId, actor.comercioId),
        eq(perfiles.id, id),
        isNull(perfiles.deletedAt),
      ),
    )
    .for('update')
  if (!u) throw new ApiError(404, 'usuario_inexistente', 'El usuario no existe')
  const error = validarGestionSobreUsuario(actor.rol, u.rol, null)
  if (error) throw new ApiError(403, 'sin_permiso', error)
  return u
}

/** Deactivating also closes their panel sessions; the cajas stop letting them in on the next pull. */
export async function cambiarActivoUsuario(
  db: DbLike,
  actor: ActorConRol,
  id: string,
  activo: boolean,
) {
  await db.transaction(async (tx) => {
    const u = await objetivo(tx as DbLike, actor, id)
    if (u.activo === activo) return
    const [admins] = await tx
      .select({ n: count() })
      .from(perfiles)
      .where(
        and(
          eq(perfiles.comercioId, actor.comercioId),
          eq(perfiles.rol, 'admin'),
          eq(perfiles.activo, true),
          isNull(perfiles.deletedAt),
        ),
      )
    const error = validarCambioUsuario(actor.perfilId, u, { activo }, admins?.n ?? 0)
    if (error) throw new ApiError(409, 'cambio_invalido', error)
    await tx
      .update(perfiles)
      .set({ activo })
      .where(and(eq(perfiles.comercioId, actor.comercioId), eq(perfiles.id, id)))
    if (!activo) {
      await tx
        .update(sesiones)
        .set({ revocadaEn: new Date() })
        .where(and(eq(sesiones.perfilId, id), isNull(sesiones.revocadaEn)))
    }
    await tx.insert(eventosPanel).values({
      tipo: activo ? 'usuario_reactivado' : 'usuario_desactivado',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { usuarioId: id, nombre: u.nombre, rol: u.rol },
    })
  })
}

/** Sedes of an encargado or cajero (admin and dueño work in all of them). */
export async function cambiarSedesUsuario(
  db: DbLike,
  actor: ActorConRol,
  id: string,
  sedeIds: string[],
) {
  await db.transaction(async (tx) => {
    const u = await objetivo(tx as DbLike, actor, id)
    if (ROLES_TODAS_LAS_SEDES.includes(u.rol)) {
      throw new ApiError(400, 'cambio_invalido', 'Ese rol trabaja en todas las sedes')
    }
    const pedidas = [...new Set(sedeIds)]
    if (!pedidas.length) throw new ApiError(400, 'cambio_invalido', 'Asigná al menos una sede')
    const validas = await tx
      .select({ id: sedes.id })
      .from(sedes)
      .where(
        and(
          eq(sedes.comercioId, actor.comercioId),
          inArray(sedes.id, pedidas),
          isNull(sedes.deletedAt),
        ),
      )
    if (validas.length !== pedidas.length) {
      throw new ApiError(400, 'referencia_invalida', 'Una de las sedes no existe')
    }
    const actuales = await tx
      .select()
      .from(perfilSedes)
      .where(
        and(
          eq(perfilSedes.comercioId, actor.comercioId),
          eq(perfilSedes.perfilId, id),
          isNull(perfilSedes.deletedAt),
        ),
      )
    const quitar = actuales.filter((a) => !pedidas.includes(a.sedeId))
    const agregar = pedidas.filter((s) => !actuales.some((a) => a.sedeId === s))
    if (!quitar.length && !agregar.length) return
    if (quitar.length) {
      await tx
        .update(perfilSedes)
        .set({ deletedAt: new Date() })
        .where(
          and(
            eq(perfilSedes.comercioId, actor.comercioId),
            inArray(
              perfilSedes.id,
              quitar.map((q) => q.id),
            ),
          ),
        )
    }
    if (agregar.length) {
      await tx
        .insert(perfilSedes)
        .values(agregar.map((sedeId) => ({ comercioId: actor.comercioId, perfilId: id, sedeId })))
    }
    await tx.insert(eventosPanel).values({
      tipo: 'usuario_sedes_cambiadas',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { usuarioId: id, nombre: u.nombre, sedes: pedidas },
    })
  })
}

/**
 * Create a user (any role) with a caja PIN. Mirrors the caja's alta: same schema (nombre,
 * rol, sedes, pin), same role rules. The perfiles insert bumps `cambio_tx` via its trigger,
 * so the new user (and its hashed PIN) pulls down to the cajas on their next sync.
 */
export async function crearUsuarioPanel(db: DbLike, actor: ActorConRol, input: unknown) {
  const datos = usuarioAltaSchema.parse(input)
  const rolError = validarGestionSobreUsuario(actor.rol, null, datos.rol)
  if (rolError) throw new ApiError(403, 'sin_permiso', rolError)
  const sedesAsignadas = sedesParaRol(datos.rol, datos.sedes)
  const pinHash = await bcrypt.hash(datos.pin, PIN_COSTO)

  return db.transaction(async (tx) => {
    const [duplicado] = await tx
      .select({ id: perfiles.id })
      .from(perfiles)
      .where(
        and(
          eq(perfiles.comercioId, actor.comercioId),
          isNull(perfiles.deletedAt),
          sql`lower(${perfiles.nombre}) = lower(${datos.nombre})`,
        ),
      )
      .limit(1)
    if (duplicado) throw new ApiError(409, 'nombre_en_uso', 'Ya hay un usuario con ese nombre')

    if (sedesAsignadas.length) {
      const validas = await tx
        .select({ id: sedes.id })
        .from(sedes)
        .where(
          and(
            eq(sedes.comercioId, actor.comercioId),
            inArray(sedes.id, sedesAsignadas),
            isNull(sedes.deletedAt),
          ),
        )
      if (validas.length !== sedesAsignadas.length) {
        throw new ApiError(400, 'referencia_invalida', 'Una de las sedes no existe')
      }
    }

    const [creado] = await tx
      .insert(perfiles)
      .values({ comercioId: actor.comercioId, nombre: datos.nombre, rol: datos.rol, pinHash })
      .returning({ id: perfiles.id })
    const id = creado!.id
    if (sedesAsignadas.length) {
      await tx
        .insert(perfilSedes)
        .values(
          sedesAsignadas.map((sedeId) => ({ comercioId: actor.comercioId, perfilId: id, sedeId })),
        )
    }
    await tx.insert(eventosPanel).values({
      tipo: 'usuario_creado',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { usuarioId: id, nombre: datos.nombre, rol: datos.rol },
    })
    return { id }
  })
}

/** Reset a user's caja PIN from the panel (hashed here, pulls down to the cajas). */
export async function cambiarPinUsuario(
  db: DbLike,
  actor: ActorConRol,
  id: string,
  input: unknown,
) {
  await db.transaction(async (tx) => {
    const u = await objetivo(tx as DbLike, actor, id)
    const datos = pinResetSchema(u.rol).parse(input)
    const pinHash = await bcrypt.hash(datos.pin, PIN_COSTO)
    await tx
      .update(perfiles)
      .set({ pinHash })
      .where(and(eq(perfiles.comercioId, actor.comercioId), eq(perfiles.id, id)))
    await tx.insert(eventosPanel).values({
      tipo: 'usuario_pin_cambiado',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { usuarioId: id, nombre: u.nombre },
    })
  })
}
