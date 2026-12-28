/**
 * Panel → Usuarios: who has access (panel and cajas), their role and sedes. From here a
 * user is created, deactivated or reactivated, their sedes change and their PIN is reset.
 * The PIN travels over HTTPS and is hashed here with bcrypt (cost 10, the same the caja
 * uses), so the stored hash verifies on the caja; it is never kept in clear. Same rules as
 * the caja: only an admin manages admins, nobody deactivates themselves, and an active
 * admin always remains.
 */
import {
  cambioRolRequierePin,
  pinResetSchema,
  rolAlcanza,
  rolDePanel,
  ROLES_TODAS_LAS_SEDES,
  sedesParaRol,
  usuarioAltaPanelSchema,
  usuarioEdicionPanelSchema,
  usuarioPasswordSchema,
  validarCambioUsuario,
  validarGestionSobreUsuario,
  type Rol,
} from '@kiosco/shared'
import bcrypt from 'bcryptjs'
import { and, asc, count, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { ApiError } from '../auth'
import { hashPassword } from '../credenciales'
import { credenciales, eventosPanel, perfiles, perfilSedes, sedes, sesiones } from '../db/schema'
import type { DbLike } from '../db/tipo'
import type { Actor } from './sedes'

/** Login email is the global key: reject if another (non-deleted) profile already uses it. */
async function emailDisponible(db: DbLike, email: string, exceptoPerfilId?: string) {
  const [dup] = await db
    .select({ id: perfiles.id })
    .from(perfiles)
    .where(
      and(
        eq(perfiles.email, email),
        isNull(perfiles.deletedAt),
        exceptoPerfilId ? ne(perfiles.id, exceptoPerfilId) : undefined,
      ),
    )
    .limit(1)
  if (dup) throw new ApiError(409, 'email_en_uso', 'Ya hay un usuario con ese email')
}

/** bcrypt cost that matches the caja's Rust hasher (PIN_COSTO), so the hash verifies there. */
const PIN_COSTO = 10

export type ActorConRol = Actor & { rol: Rol }

export async function listarUsuariosPanel(db: DbLike, actor: ActorConRol) {
  const comercioId = actor.comercioId
  const filas = await db
    .select({
      id: perfiles.id,
      nombre: perfiles.nombre,
      email: perfiles.email,
      rol: perfiles.rol,
      activo: perfiles.activo,
      pinHash: perfiles.pinHash,
      passwordHash: credenciales.passwordHash,
    })
    .from(perfiles)
    .leftJoin(credenciales, eq(credenciales.perfilId, perfiles.id))
    .where(and(eq(perfiles.comercioId, comercioId), isNull(perfiles.deletedAt)))
    .orderBy(asc(perfiles.nombre))
  const asignadas = await db
    .select({ perfilId: perfilSedes.perfilId, sedeId: sedes.id, nombre: sedes.nombre })
    .from(perfilSedes)
    .innerJoin(sedes, and(eq(sedes.comercioId, comercioId), eq(sedes.id, perfilSedes.sedeId)))
    .where(and(eq(perfilSedes.comercioId, comercioId), isNull(perfilSedes.deletedAt)))
    .orderBy(asc(sedes.nombre))
  return filas
    .filter((u) => rolAlcanza(actor.rol, u.rol))
    .map(({ pinHash, passwordHash, ...u }) => ({
      ...u,
      tienePin: !!pinHash,
      tieneClave: !!passwordHash,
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
  const datos = usuarioAltaPanelSchema.parse(input)
  const rolError = validarGestionSobreUsuario(actor.rol, null, datos.rol)
  if (rolError) throw new ApiError(403, 'sin_permiso', rolError)
  const sedesAsignadas = sedesParaRol(datos.rol, datos.sedes)
  const esPanel = rolDePanel(datos.rol)
  const [pinHash, passwordHash] = await Promise.all([
    bcrypt.hash(datos.pin, PIN_COSTO),
    esPanel ? hashPassword(datos.password) : Promise.resolve(null),
  ])
  if (esPanel) await emailDisponible(db, datos.email)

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
    if (esPanel) await emailDisponible(tx as DbLike, datos.email)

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
      .values({
        comercioId: actor.comercioId,
        nombre: datos.nombre,
        rol: datos.rol,
        pinHash,
        email: esPanel ? datos.email : null,
      })
      .returning({ id: perfiles.id })
    const id = creado!.id
    if (esPanel && passwordHash) {
      await tx.insert(credenciales).values({ perfilId: id, passwordHash })
    }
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

/** Count of active admins in the comercio (for the "last admin" guard). */
async function adminsActivos(db: DbLike, comercioId: string): Promise<number> {
  const [r] = await db
    .select({ n: count() })
    .from(perfiles)
    .where(
      and(
        eq(perfiles.comercioId, comercioId),
        eq(perfiles.rol, 'admin'),
        eq(perfiles.activo, true),
        isNull(perfiles.deletedAt),
      ),
    )
  return r?.n ?? 0
}

/** Set a user's sedes to exactly `sedeIds` (soft-deletes the removed, inserts the added). */
async function fijarSedes(
  tx: DbLike,
  comercioId: string,
  perfilId: string,
  sedeIds: string[],
): Promise<{ cambio: boolean }> {
  if (sedeIds.length) {
    const validas = await tx
      .select({ id: sedes.id })
      .from(sedes)
      .where(
        and(eq(sedes.comercioId, comercioId), inArray(sedes.id, sedeIds), isNull(sedes.deletedAt)),
      )
    if (validas.length !== sedeIds.length) {
      throw new ApiError(400, 'referencia_invalida', 'Una de las sedes no existe')
    }
  }
  const actuales = await tx
    .select()
    .from(perfilSedes)
    .where(
      and(
        eq(perfilSedes.comercioId, comercioId),
        eq(perfilSedes.perfilId, perfilId),
        isNull(perfilSedes.deletedAt),
      ),
    )
  const quitar = actuales.filter((a) => !sedeIds.includes(a.sedeId))
  const agregar = sedeIds.filter((s) => !actuales.some((a) => a.sedeId === s))
  if (quitar.length) {
    await tx
      .update(perfilSedes)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(perfilSedes.comercioId, comercioId),
          inArray(
            perfilSedes.id,
            quitar.map((q) => q.id),
          ),
        ),
      )
  }
  if (agregar.length) {
    await tx.insert(perfilSedes).values(agregar.map((sedeId) => ({ comercioId, perfilId, sedeId })))
  }
  return { cambio: quitar.length + agregar.length > 0 }
}

/**
 * Edit a user from the panel: name, role, sedes and (for admin/dueño) the panel email. A
 * role whose minimum PIN is longer requires a new PIN in the same call. The password is
 * changed separately (cambiarPasswordUsuario).
 */
export async function editarUsuarioPanel(
  db: DbLike,
  actor: ActorConRol,
  id: string,
  input: unknown,
) {
  const datos = usuarioEdicionPanelSchema.parse(input)
  const esPanel = rolDePanel(datos.rol)
  if (esPanel) await emailDisponible(db, datos.email, id)
  const sedesAsignadas = sedesParaRol(datos.rol, datos.sedes)

  await db.transaction(async (tx) => {
    const u = await objetivo(tx as DbLike, actor, id)
    const rolError = validarGestionSobreUsuario(actor.rol, u.rol, datos.rol)
    if (rolError) throw new ApiError(403, 'sin_permiso', rolError)

    const [dupNombre] = await tx
      .select({ id: perfiles.id })
      .from(perfiles)
      .where(
        and(
          eq(perfiles.comercioId, actor.comercioId),
          ne(perfiles.id, id),
          isNull(perfiles.deletedAt),
          sql`lower(${perfiles.nombre}) = lower(${datos.nombre})`,
        ),
      )
      .limit(1)
    if (dupNombre) throw new ApiError(409, 'nombre_en_uso', 'Ya hay un usuario con ese nombre')

    const cambioError = validarCambioUsuario(
      actor.perfilId,
      { id: u.id, rol: u.rol, activo: u.activo },
      { rol: datos.rol },
      await adminsActivos(tx as DbLike, actor.comercioId),
    )
    if (cambioError) throw new ApiError(409, 'cambio_invalido', cambioError)

    const cambiaRol = datos.rol !== u.rol
    let pinHash: string | undefined
    if (datos.pin) {
      const { pin } = pinResetSchema(datos.rol).parse({
        pin: datos.pin,
        pinConfirmacion: datos.pinConfirmacion ?? datos.pin,
      })
      pinHash = await bcrypt.hash(pin, PIN_COSTO)
    } else if (cambiaRol && cambioRolRequierePin(u.rol, datos.rol)) {
      throw new ApiError(
        400,
        'pin_requerido',
        'Para pasar a este rol hace falta un PIN nuevo (más largo)',
      )
    }

    await tx
      .update(perfiles)
      .set({
        nombre: datos.nombre,
        rol: datos.rol,
        email: esPanel ? datos.email : null,
        ...(pinHash ? { pinHash } : {}),
      })
      .where(and(eq(perfiles.comercioId, actor.comercioId), eq(perfiles.id, id)))

    const { cambio: cambioSedes } = await fijarSedes(
      tx as DbLike,
      actor.comercioId,
      id,
      sedesAsignadas,
    )

    await tx.insert(eventosPanel).values({
      tipo: 'usuario_editado',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: {
        usuarioId: id,
        nombre: datos.nombre,
        rolAnterior: u.rol,
        rol: datos.rol,
        cambioSedes,
        pinReseteado: !!pinHash,
      },
    })
  })
}

/**
 * Soft-delete a user from the panel (hidden from the panel and, on the next sync, from the
 * cajas). Can't delete yourself or the last active admin. Closes their panel sessions.
 */
export async function eliminarUsuarioPanel(db: DbLike, actor: ActorConRol, id: string) {
  await db.transaction(async (tx) => {
    const u = await objetivo(tx as DbLike, actor, id)
    if (u.id === actor.perfilId) {
      throw new ApiError(409, 'cambio_invalido', 'No podés eliminar tu propio usuario')
    }
    if (
      u.rol === 'admin' &&
      u.activo &&
      (await adminsActivos(tx as DbLike, actor.comercioId)) <= 1
    ) {
      throw new ApiError(
        409,
        'cambio_invalido',
        'Tiene que quedar al menos un administrador activo',
      )
    }
    const now = new Date()
    await tx
      .update(perfiles)
      .set({ deletedAt: now })
      .where(and(eq(perfiles.comercioId, actor.comercioId), eq(perfiles.id, id)))
    await tx
      .update(sesiones)
      .set({ revocadaEn: now })
      .where(and(eq(sesiones.perfilId, id), isNull(sesiones.revocadaEn)))
    await tx.insert(eventosPanel).values({
      tipo: 'usuario_eliminado',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { usuarioId: id, nombre: u.nombre, rol: u.rol },
    })
  })
}

/**
 * Set / reset the panel password of an admin or dueño (creates the credenciales row if it
 * doesn't exist yet). Only valid for roles that access the panel.
 */
export async function cambiarPasswordUsuario(
  db: DbLike,
  actor: ActorConRol,
  id: string,
  input: unknown,
) {
  const datos = usuarioPasswordSchema.parse(input)
  const passwordHash = await hashPassword(datos.password)
  await db.transaction(async (tx) => {
    const u = await objetivo(tx as DbLike, actor, id)
    if (!rolDePanel(u.rol)) {
      throw new ApiError(400, 'sin_panel', 'Ese rol no entra al panel, no necesita contraseña')
    }
    if (!u.email) {
      throw new ApiError(409, 'sin_email', 'Primero cargale un email al usuario (editándolo)')
    }
    const [cred] = await tx
      .select({ perfilId: credenciales.perfilId })
      .from(credenciales)
      .where(eq(credenciales.perfilId, id))
      .limit(1)
    if (cred) {
      await tx
        .update(credenciales)
        .set({ passwordHash, fallosConsecutivos: 0, bloqueadoHasta: null, updatedAt: new Date() })
        .where(eq(credenciales.perfilId, id))
    } else {
      await tx.insert(credenciales).values({ perfilId: id, passwordHash })
    }
    await tx.insert(eventosPanel).values({
      tipo: 'usuario_clave_cambiada',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { usuarioId: id, nombre: u.nombre },
    })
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
