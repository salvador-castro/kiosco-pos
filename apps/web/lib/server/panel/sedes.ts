/**
 * Sedes and cajas of the session's comercio (panel, F2.1b). Every query is scoped by
 * `comercioId`, which comes from the session (apiRoute), never from the request.
 */
import { datosFiscalesSchema, type CondicionIva, type SedeDatos } from '@kiosco/shared'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { ApiError } from '../auth'
import { cajas, dispositivosCaja, eventosPanel, sedes, type EstadoColaCaja } from '../db/schema'
import { errorPg } from '../db/errores'
import type { DbLike } from '../db/tipo'

export interface Actor {
  comercioId: string
  perfilId: string
}

export interface SedeConCajas {
  id: string
  nombre: string
  codigo: string
  domicilio: string | null
  activa: boolean
  razonSocial: string | null
  cuit: string | null
  condicionIva: string | null
  ingresosBrutos: string | null
  inicioActividades: string | null
  puntoVenta: number | null
  cajas: {
    id: string
    nombre: string
    numero: number
    pcVinculada: boolean
    /** Name of the linked PC (its hostname), e.g. CAMKIOSCO2. */
    nombreEquipo: string | null
    /** Last contact of its PC (push/pull), ISO; null if it never synced. */
    ultimaSync: string | null
    versionApp: string | null
    /** Queue state the caja reported in its last pull (null: unlinked or older app). */
    estadoCola: EstadoColaCaja | null
  }[]
}

/** Postgres unique violation → 409 with a message for the user. */
function duplicado(err: unknown, mensajes: Record<string, string>): never {
  const pg = errorPg(err)
  if (pg?.code === '23505') {
    throw new ApiError(
      409,
      'duplicado',
      mensajes[pg.restriccion] ?? 'Ya existe un registro con esos datos',
    )
  }
  throw err
}

export async function listarSedes(db: DbLike, comercioId: string): Promise<SedeConCajas[]> {
  const filasSedes = await db
    .select({
      id: sedes.id,
      nombre: sedes.nombre,
      codigo: sedes.codigo,
      domicilio: sedes.domicilio,
      activa: sedes.activa,
      razonSocial: sedes.razonSocial,
      cuit: sedes.cuit,
      condicionIva: sedes.condicionIva,
      ingresosBrutos: sedes.ingresosBrutos,
      inicioActividades: sedes.inicioActividades,
      puntoVenta: sedes.puntoVenta,
    })
    .from(sedes)
    .where(and(eq(sedes.comercioId, comercioId), isNull(sedes.deletedAt)))
    .orderBy(asc(sedes.nombre))
  const filasCajas = await db
    .select({
      id: cajas.id,
      sedeId: cajas.sedeId,
      nombre: cajas.nombre,
      numero: cajas.numero,
      dispositivo: dispositivosCaja.id,
      nombreEquipo: dispositivosCaja.nombreEquipo,
      ultimoUso: dispositivosCaja.ultimoUsoEn,
      estadoCola: dispositivosCaja.estadoCola,
      versionApp: cajas.versionApp,
    })
    .from(cajas)
    .leftJoin(
      dispositivosCaja,
      and(eq(dispositivosCaja.cajaId, cajas.id), isNull(dispositivosCaja.revocadoEn)),
    )
    .where(and(eq(cajas.comercioId, comercioId), isNull(cajas.deletedAt)))
    .orderBy(asc(cajas.numero))
  return filasSedes.map((s) => ({
    ...s,
    cajas: filasCajas
      .filter((c) => c.sedeId === s.id)
      .map(
        ({ id, nombre, numero, dispositivo, nombreEquipo, ultimoUso, versionApp, estadoCola }) => ({
          id,
          nombre,
          numero,
          pcVinculada: dispositivo !== null,
          nombreEquipo: dispositivo === null ? null : nombreEquipo,
          ultimaSync: ultimoUso?.toISOString() ?? null,
          versionApp,
          estadoCola: dispositivo === null ? null : estadoCola,
        }),
      ),
  }))
}

/** `d` already validated with `sedeSchema` (apiRoute body). */
export async function crearSede(db: DbLike, actor: Actor, d: SedeDatos): Promise<{ id: string }> {
  try {
    const [s] = await db
      .insert(sedes)
      .values({ ...d, comercioId: actor.comercioId })
      .returning({ id: sedes.id })
    await db.insert(eventosPanel).values({
      tipo: 'sede_creada',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { sedeId: s!.id, nombre: d.nombre, codigo: d.codigo },
    })
    return s!
  } catch (err) {
    duplicado(err, {
      sedes_nombre_key: `Ya hay una sede llamada ${d.nombre}`,
      sedes_codigo_key: `El código ${d.codigo} ya lo usa otra sede`,
    })
  }
}

export async function crearCaja(
  db: DbLike,
  actor: Actor,
  sedeId: string,
  /** Already validated with `cajaSchema` (apiRoute body). */
  d: { nombre: string; numero: number },
): Promise<{ id: string }> {
  const [sede] = await db
    .select({ id: sedes.id })
    .from(sedes)
    .where(
      and(eq(sedes.id, sedeId), eq(sedes.comercioId, actor.comercioId), isNull(sedes.deletedAt)),
    )
  // Another comercio's sede looks exactly like a missing one.
  if (!sede) throw new ApiError(404, 'sede_inexistente', 'La sede no existe')
  try {
    const [c] = await db
      .insert(cajas)
      .values({ ...d, sedeId, comercioId: actor.comercioId })
      .returning({ id: cajas.id })
    await db.insert(eventosPanel).values({
      tipo: 'caja_creada',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { cajaId: c!.id, sedeId, nombre: d.nombre, numero: d.numero },
    })
    return c!
  } catch (err) {
    duplicado(err, {
      cajas_nombre_key: `Ya hay una caja llamada ${d.nombre} en esta sede`,
      cajas_numero_key: `La caja número ${d.numero} ya existe en esta sede`,
    })
  }
}

export interface SedeBasica {
  nombre: string
  codigo: string
  domicilio: string | null
}

/** Edits a sede's name, code and address. Fiscal data is managed separately (not touched). */
export async function editarSede(
  db: DbLike,
  actor: Actor,
  sedeId: string,
  d: SedeBasica,
): Promise<{ id: string }> {
  const [sede] = await db
    .select({ id: sedes.id })
    .from(sedes)
    .where(
      and(eq(sedes.id, sedeId), eq(sedes.comercioId, actor.comercioId), isNull(sedes.deletedAt)),
    )
  if (!sede) throw new ApiError(404, 'sede_inexistente', 'La sede no existe')
  try {
    await db
      .update(sedes)
      .set(d)
      .where(and(eq(sedes.id, sedeId), eq(sedes.comercioId, actor.comercioId)))
    await db.insert(eventosPanel).values({
      tipo: 'sede_editada',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { sedeId, nombre: d.nombre, codigo: d.codigo },
    })
    return { id: sedeId }
  } catch (err) {
    duplicado(err, {
      sedes_nombre_key: `Ya hay una sede llamada ${d.nombre}`,
      sedes_codigo_key: `El código ${d.codigo} ya lo usa otra sede`,
    })
  }
}

export interface DatosFiscalesSede {
  razonSocial: string | null
  cuit: string | null
  condicionIva: CondicionIva | null
  ingresosBrutos: string | null
  inicioActividades: string | null
  puntoVenta: number | null
}

/**
 * Panel rule on top of the shared schema: a sede given a fiscal identity must also carry its
 * inicio de actividades (required to invoice). Enforced here and in the API — never in shared,
 * which the cajas share and where the date stays optional.
 */
export const datosFiscalesPanelSchema = datosFiscalesSchema.superRefine((d, ctx) => {
  const tieneFiscal = d.razonSocial || d.cuit || d.condicionIva || d.puntoVenta
  if (tieneFiscal && !d.inicioActividades) {
    ctx.addIssue({
      code: 'custom',
      path: ['inicioActividades'],
      message: 'Ingresá la fecha de inicio de actividades',
    })
  }
})

/** Edits a sede's fiscal data (Facturación → Datos fiscales). `d` validated with datosFiscalesSchema. */
export async function editarDatosFiscales(
  db: DbLike,
  actor: Actor,
  sedeId: string,
  d: DatosFiscalesSede,
): Promise<{ id: string }> {
  const [sede] = await db
    .select({ id: sedes.id })
    .from(sedes)
    .where(
      and(eq(sedes.id, sedeId), eq(sedes.comercioId, actor.comercioId), isNull(sedes.deletedAt)),
    )
  if (!sede) throw new ApiError(404, 'sede_inexistente', 'La sede no existe')
  await db
    .update(sedes)
    .set(d)
    .where(and(eq(sedes.id, sedeId), eq(sedes.comercioId, actor.comercioId)))
  await db.insert(eventosPanel).values({
    tipo: 'sede_editada',
    comercioId: actor.comercioId,
    perfilId: actor.perfilId,
    detalle: { sedeId, fiscal: true },
  })
  return { id: sedeId }
}

async function cajaDelComercio(db: DbLike, actor: Actor, cajaId: string) {
  const [caja] = await db
    .select({ id: cajas.id, sedeId: cajas.sedeId, nombre: cajas.nombre, numero: cajas.numero })
    .from(cajas)
    .where(
      and(eq(cajas.id, cajaId), eq(cajas.comercioId, actor.comercioId), isNull(cajas.deletedAt)),
    )
  if (!caja) throw new ApiError(404, 'caja_inexistente', 'La caja no existe')
  return caja
}

/** Edits a caja's name and number. `d` validated with cajaSchema. */
export async function editarCaja(
  db: DbLike,
  actor: Actor,
  cajaId: string,
  d: { nombre: string; numero: number },
): Promise<{ id: string }> {
  await cajaDelComercio(db, actor, cajaId)
  try {
    await db
      .update(cajas)
      .set(d)
      .where(and(eq(cajas.id, cajaId), eq(cajas.comercioId, actor.comercioId)))
    await db.insert(eventosPanel).values({
      tipo: 'caja_editada',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { cajaId, nombre: d.nombre, numero: d.numero },
    })
    return { id: cajaId }
  } catch (err) {
    duplicado(err, {
      cajas_nombre_key: `Ya hay una caja llamada ${d.nombre} en esta sede`,
      cajas_numero_key: `La caja número ${d.numero} ya existe en esta sede`,
    })
  }
}

/**
 * Unlinks the PC currently bound to a caja: revokes its device token so it stops syncing
 * and the caja can be linked to another PC. No-op (returns false) if there is no linked PC.
 */
export async function desvincularCaja(
  db: DbLike,
  actor: Actor,
  cajaId: string,
  ahora = new Date(),
): Promise<boolean> {
  const caja = await cajaDelComercio(db, actor, cajaId)
  const [dispositivo] = await db
    .select({ id: dispositivosCaja.id, nombreEquipo: dispositivosCaja.nombreEquipo })
    .from(dispositivosCaja)
    .where(
      and(
        eq(dispositivosCaja.comercioId, actor.comercioId),
        eq(dispositivosCaja.cajaId, cajaId),
        isNull(dispositivosCaja.revocadoEn),
      ),
    )
  if (!dispositivo) return false
  await db
    .update(dispositivosCaja)
    .set({ revocadoEn: ahora, revocadoPor: actor.perfilId })
    .where(eq(dispositivosCaja.id, dispositivo.id))
  await db.insert(eventosPanel).values({
    tipo: 'caja_desvinculada',
    comercioId: actor.comercioId,
    perfilId: actor.perfilId,
    detalle: {
      cajaId,
      sedeId: caja.sedeId,
      nombre: caja.nombre,
      numero: caja.numero,
      nombreEquipo: dispositivo.nombreEquipo,
    },
  })
  return true
}

/**
 * Soft-deletes a caja. A caja with a PC still linked must be unlinked first (so its token
 * is revoked and it can't keep syncing). Its past sales and shifts stay.
 */
export async function eliminarCaja(
  db: DbLike,
  actor: Actor,
  cajaId: string,
  ahora = new Date(),
): Promise<void> {
  const caja = await cajaDelComercio(db, actor, cajaId)
  const [dispositivo] = await db
    .select({ id: dispositivosCaja.id })
    .from(dispositivosCaja)
    .where(and(eq(dispositivosCaja.cajaId, cajaId), isNull(dispositivosCaja.revocadoEn)))
  if (dispositivo) {
    throw new ApiError(
      409,
      'caja_con_pc',
      'La caja tiene una PC vinculada. Desvinculala antes de eliminarla.',
    )
  }
  await db
    .update(cajas)
    .set({ deletedAt: ahora })
    .where(and(eq(cajas.id, cajaId), eq(cajas.comercioId, actor.comercioId)))
  await db.insert(eventosPanel).values({
    tipo: 'caja_eliminada',
    comercioId: actor.comercioId,
    perfilId: actor.perfilId,
    detalle: { cajaId, sedeId: caja.sedeId, nombre: caja.nombre, numero: caja.numero },
  })
}
