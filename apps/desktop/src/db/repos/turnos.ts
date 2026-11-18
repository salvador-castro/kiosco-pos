import { newId } from '@kiosco/shared'
import { and, desc, eq } from 'drizzle-orm'
import type { Db } from '../proxy'
import { perfiles, turnos } from '../schema'
import {
  ErrorNegocio,
  enSerie,
  exigirPermiso,
  insertOutbox,
  iso,
  metaAlta,
  type Actor,
} from './comun'

export interface TurnoAbierto {
  id: string
  numero: number
  abiertoEn: string
  montoInicial: number
  abiertoPor: string
}

/** The open cash session of this caja, or null. */
export async function turnoAbierto(db: Db, cajaId: string): Promise<TurnoAbierto | null> {
  const t = await db
    .select({
      id: turnos.id,
      numero: turnos.numero,
      abiertoEn: turnos.abiertoEn,
      montoInicial: turnos.montoInicial,
      abiertoPor: perfiles.nombre,
    })
    .from(turnos)
    .innerJoin(perfiles, eq(perfiles.id, turnos.perfilId))
    .where(and(eq(turnos.cajaId, cajaId), eq(turnos.estado, 'abierto')))
    .get()
  return t ?? null
}

/**
 * Minimal opening (bloque 4): who and with how much cash. Withdrawals and the Z close come
 * in bloque 7. Any role can open (`caja.abrir_cerrar`). The partial unique index on open
 * sessions makes a double opening fail.
 */
export function abrirTurno(db: Db, actor: Actor, montoInicial: number, now = new Date()) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'caja.abrir_cerrar')
    if (!Number.isSafeInteger(montoInicial) || montoInicial < 0) {
      throw new ErrorNegocio('Monto inicial inválido')
    }
    if (await turnoAbierto(db, actor.cajaId)) {
      throw new ErrorNegocio('Ya hay un turno abierto en esta caja')
    }
    const ultimo = await db
      .select({ numero: turnos.numero })
      .from(turnos)
      .where(eq(turnos.cajaId, actor.cajaId))
      .orderBy(desc(turnos.numero))
      .get()
    const fila = {
      id: newId(),
      sedeId: actor.sedeId,
      cajaId: actor.cajaId,
      numero: (ultimo?.numero ?? 0) + 1,
      perfilId: actor.perfilId,
      perfilCierreId: null,
      abiertoEn: iso(now),
      cerradoEn: null,
      montoInicial,
      diferencia: null,
      estado: 'abierto' as const,
      ...metaAlta(now),
    } satisfies typeof turnos.$inferInsert
    await db.batch([
      db.insert(turnos).values(fila),
      insertOutbox(db, 'turnos', fila.id, turnos, fila, now),
    ])
    return fila.id
  })
}
