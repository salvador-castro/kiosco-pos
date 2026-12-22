/**
 * Vales (see @kiosco/shared vales.ts): list them with what's still owed and register their
 * payments. Vales and payments of every caja arrive by sync, so any caja can charge them.
 */
import { newId, pendienteVale, validarCobroVale, type MedioCobroVale } from '@kiosco/shared'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { Db } from '../proxy'
import { cajas, cobrosVale, perfiles, sedes, vales } from '../schema'
import { ErrorNegocio, enSerie, insertOutbox, iso, type Actor } from './comun'
import { exigirTurnoPropio } from './turnos'

export interface ValeFila {
  id: string
  numero: string
  fecha: string
  sede: string
  caja: string
  atendio: string
  monto: number
  cobrado: number
  pendiente: number
}

/**
 * Paid so far. Written with qualified names on purpose: in a one-table select Drizzle
 * prints columns unqualified, and `vale_id = id` would compare cobros_vale with itself.
 */
const cobrado = sql<number>`coalesce((select sum(cv.monto) from cobros_vale cv where cv.vale_id = "vales"."id"), 0)`

/** Pending (something still owed) or paid vales, newest first; `busqueda` = part of the number. */
export async function listarVales(
  db: Db,
  { estado, busqueda = '' }: { estado: 'pendientes' | 'pagados'; busqueda?: string },
): Promise<ValeFila[]> {
  const b = busqueda.trim().replace(/[\\%_]/g, (c) => `\\${c}`)
  const filas = await db
    .select({
      id: vales.id,
      numero: vales.numero,
      fecha: vales.createdAt,
      sede: sedes.nombre,
      caja: cajas.nombre,
      atendio: perfiles.nombre,
      monto: vales.monto,
      cobrado,
    })
    .from(vales)
    .innerJoin(sedes, eq(sedes.id, vales.sedeId))
    .innerJoin(cajas, eq(cajas.id, vales.cajaId))
    .innerJoin(perfiles, eq(perfiles.id, vales.perfilId))
    .where(
      and(
        estado === 'pendientes'
          ? sql`${vales.monto} > ${cobrado}`
          : sql`${vales.monto} <= ${cobrado}`,
        b ? sql`${vales.numero} like ${`%${b}%`} escape '\\'` : undefined,
      ),
    )
    .orderBy(desc(vales.createdAt))
    .limit(200)
  return filas.map((f) => ({ ...f, pendiente: pendienteVale(f.monto, f.cobrado) }))
}

/** Total still owed across all vales (header of the screen). */
export async function totalPendienteVales(db: Db): Promise<number> {
  const r = await db
    .select({ t: sql<number>`coalesce(sum(max(${vales.monto} - ${cobrado}, 0)), 0)` })
    .from(vales)
    .get()
  return r?.t ?? 0
}

export interface CobroValeInput {
  valeId: string
  monto: number
  medio: MedioCobroVale
}

/**
 * Registers a payment of a vale in the actor's open shift (the money comes into it).
 * Serialized so two quick payments can't both pass the "not more than owed" check.
 */
export function cobrarVale(db: Db, actor: Actor, c: CobroValeInput, now = new Date()) {
  return enSerie(db, async () => {
    const turno = await exigirTurnoPropio(db, actor)
    const v = await db
      .select({ numero: vales.numero, monto: vales.monto, cobrado })
      .from(vales)
      .where(eq(vales.id, c.valeId))
      .get()
    if (!v) throw new ErrorNegocio('El vale no existe')
    const pendiente = pendienteVale(v.monto, v.cobrado)
    const error = validarCobroVale(c.monto, pendiente)
    if (error) throw new ErrorNegocio(error)
    const fila = {
      id: newId(),
      valeId: c.valeId,
      sedeId: actor.sedeId,
      cajaId: actor.cajaId,
      turnoId: turno.id,
      perfilId: actor.perfilId,
      medio: c.medio,
      monto: c.monto,
      createdAt: iso(now),
    } satisfies typeof cobrosVale.$inferInsert
    await db.batch([
      db.insert(cobrosVale).values(fila),
      insertOutbox(db, 'cobros_vale', fila.id, cobrosVale, fila, now),
    ])
    return { numero: v.numero, pendiente: pendiente - c.monto, fecha: fila.createdAt }
  })
}
