/**
 * Sedes and cajas of the session's comercio (panel, F2.1b). Every query is scoped by
 * `comercioId`, which comes from the session (apiRoute), never from the request.
 */
import type { SedeDatos } from '@kiosco/shared'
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
  puntoVenta: number | null
  cajas: {
    id: string
    nombre: string
    numero: number
    pcVinculada: boolean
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
      .map(({ id, nombre, numero, dispositivo, ultimoUso, versionApp, estadoCola }) => ({
        id,
        nombre,
        numero,
        pcVinculada: dispositivo !== null,
        ultimaSync: ultimoUso?.toISOString() ?? null,
        versionApp,
        estadoCola: dispositivo === null ? null : estadoCola,
      })),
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
