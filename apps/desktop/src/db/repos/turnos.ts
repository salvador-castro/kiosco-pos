import { newId } from '@kiosco/shared'
import { and, desc, eq } from 'drizzle-orm'
import type { Db } from '../proxy'
import { perfiles, sesionesCaja } from '../schema'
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
  abiertaEn: string
  montoInicial: number
  abiertoPor: string
}

/** The open cash session of this terminal, or null. */
export async function turnoAbierto(db: Db, terminalId: string): Promise<TurnoAbierto | null> {
  const t = await db
    .select({
      id: sesionesCaja.id,
      numero: sesionesCaja.numero,
      abiertaEn: sesionesCaja.abiertaEn,
      montoInicial: sesionesCaja.montoInicial,
      abiertoPor: perfiles.nombre,
    })
    .from(sesionesCaja)
    .innerJoin(perfiles, eq(perfiles.id, sesionesCaja.perfilAperturaId))
    .where(and(eq(sesionesCaja.terminalId, terminalId), eq(sesionesCaja.estado, 'abierta')))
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
    if (await turnoAbierto(db, actor.terminalId)) {
      throw new ErrorNegocio('Ya hay un turno abierto en esta caja')
    }
    const ultimo = await db
      .select({ numero: sesionesCaja.numero })
      .from(sesionesCaja)
      .where(eq(sesionesCaja.terminalId, actor.terminalId))
      .orderBy(desc(sesionesCaja.numero))
      .get()
    const fila = {
      id: newId(),
      terminalId: actor.terminalId,
      numero: (ultimo?.numero ?? 0) + 1,
      perfilAperturaId: actor.perfilId,
      perfilCierreId: null,
      abiertaEn: iso(now),
      cerradaEn: null,
      montoInicial,
      diferencia: null,
      estado: 'abierta' as const,
      ...metaAlta(now),
    } satisfies typeof sesionesCaja.$inferInsert
    await db.batch([
      db.insert(sesionesCaja).values(fila),
      insertOutbox(db, 'sesiones_caja', fila.id, sesionesCaja, fila, now),
    ])
    return fila.id
  })
}
