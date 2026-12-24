/**
 * "Vincular esta PC" (PROJECT_SPEC §3.1): an admin or dueño (session with MFA) links the
 * PC to a free caja. The PC gets a device token (only its SHA-256 is stored) and the
 * initial download: comercio, sedes, cajas and the users that can log into that caja.
 * "Reemplazar PC" revokes the previous device of the caja first.
 */
import { and, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm'
import { ApiError } from '../auth'
import {
  cajas,
  comercios,
  dispositivosCaja,
  eventosPanel,
  perfiles,
  perfilSedes,
  sedes,
  type EstadoColaCaja,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import { hashToken, nuevoToken } from '../tokens'
import type { Contexto } from './sesion'

export interface Dispositivo {
  dispositivoId: string
  comercioId: string
  sedeId: string
  cajaId: string
}

/** Live device by token hash: not revoked, and its caja, sede and comercio still exist. */
export async function buscarDispositivo(
  db: DbLike,
  tokenHash: string,
): Promise<Dispositivo | null> {
  const [d] = await db
    .select({
      dispositivoId: dispositivosCaja.id,
      comercioId: cajas.comercioId,
      sedeId: cajas.sedeId,
      cajaId: cajas.id,
    })
    .from(dispositivosCaja)
    .innerJoin(cajas, eq(cajas.id, dispositivosCaja.cajaId))
    .innerJoin(sedes, eq(sedes.id, cajas.sedeId))
    .innerJoin(comercios, eq(comercios.id, cajas.comercioId))
    .where(
      and(
        eq(dispositivosCaja.tokenHash, tokenHash),
        isNull(dispositivosCaja.revocadoEn),
        eq(dispositivosCaja.comercioId, cajas.comercioId),
        isNull(cajas.deletedAt),
        isNull(sedes.deletedAt),
        isNull(comercios.deletedAt),
      ),
    )
    .limit(1)
  return d ?? null
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)

/** Everything the PC needs to start working offline in that caja. */
export async function descargaInicial(db: DbLike, comercioId: string, sedeId: string) {
  const [c] = await db.select().from(comercios).where(eq(comercios.id, comercioId))
  const filasSedes = await db
    .select()
    .from(sedes)
    .where(and(eq(sedes.comercioId, comercioId), isNull(sedes.deletedAt)))
  const filasCajas = await db
    .select()
    .from(cajas)
    .where(and(eq(cajas.comercioId, comercioId), isNull(cajas.deletedAt)))
  // Users of this sede, plus admins and dueños (every sede). Only those with a PIN can
  // log into a caja.
  const deLaSede = db
    .select({ id: perfilSedes.perfilId })
    .from(perfilSedes)
    .where(
      and(
        eq(perfilSedes.comercioId, comercioId),
        eq(perfilSedes.sedeId, sedeId),
        isNull(perfilSedes.deletedAt),
      ),
    )
  const filasPerfiles = await db
    .select()
    .from(perfiles)
    .where(
      and(
        eq(perfiles.comercioId, comercioId),
        isNull(perfiles.deletedAt),
        isNotNull(perfiles.pinHash),
        or(inArray(perfiles.rol, ['admin', 'duenio']), inArray(perfiles.id, deLaSede)),
      ),
    )
  const ids = filasPerfiles.map((p) => p.id)
  const filasPerfilSedes = ids.length
    ? await db
        .select()
        .from(perfilSedes)
        .where(
          and(
            eq(perfilSedes.comercioId, comercioId),
            inArray(perfilSedes.perfilId, ids),
            isNull(perfilSedes.deletedAt),
          ),
        )
    : []

  const meta = (r: { createdAt: Date; updatedAt: Date; version: number }) => ({
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    version: r.version,
  })
  return {
    comercio: {
      id: c!.id,
      razonSocial: c!.razonSocial,
      cuit: c!.cuit,
      condicionIva: c!.condicionIva,
      domicilio: c!.domicilio,
      inicioActividades: c!.inicioActividades,
      puntoVenta: c!.puntoVenta,
      ...meta(c!),
    },
    sedes: filasSedes.map((s) => ({
      id: s.id,
      nombre: s.nombre,
      codigo: s.codigo,
      domicilio: s.domicilio,
      activa: s.activa,
      razonSocial: s.razonSocial,
      cuit: s.cuit,
      condicionIva: s.condicionIva,
      inicioActividades: s.inicioActividades,
      puntoVenta: s.puntoVenta,
      ...meta(s),
    })),
    cajas: filasCajas.map((k) => ({
      id: k.id,
      sedeId: k.sedeId,
      nombre: k.nombre,
      numero: k.numero,
      versionApp: k.versionApp,
      ultimoSync: iso(k.ultimoSync),
      ...meta(k),
    })),
    perfiles: filasPerfiles.map((p) => ({
      id: p.id,
      nombre: p.nombre,
      rol: p.rol,
      pinHash: p.pinHash!,
      activo: p.activo,
      ...meta(p),
    })),
    perfilSedes: filasPerfilSedes.map((ps) => ({
      id: ps.id,
      perfilId: ps.perfilId,
      sedeId: ps.sedeId,
      ...meta(ps),
    })),
  }
}

export type DescargaInicial = Awaited<ReturnType<typeof descargaInicial>>

export async function vincularCaja(
  db: DbLike,
  actor: { comercioId: string; perfilId: string },
  datos: {
    cajaId: string
    reemplazar: boolean
    nombreEquipo: string | null
    versionApp: string | null
  },
  ctx: Contexto,
): Promise<{ token: string; sedeId: string; cajaId: string; descarga: DescargaInicial }> {
  const [caja] = await db
    .select({ id: cajas.id, sedeId: cajas.sedeId, nombre: cajas.nombre })
    .from(cajas)
    .innerJoin(sedes, eq(sedes.id, cajas.sedeId))
    .where(
      and(
        eq(cajas.id, datos.cajaId),
        eq(cajas.comercioId, actor.comercioId),
        isNull(cajas.deletedAt),
        isNull(sedes.deletedAt),
      ),
    )
  // Another comercio's caja looks exactly like a missing one.
  if (!caja) throw new ApiError(404, 'caja_inexistente', 'La caja no existe')

  const token = nuevoToken()
  await db.transaction(async (tx) => {
    const [actual] = await tx
      .select({ id: dispositivosCaja.id })
      .from(dispositivosCaja)
      .where(and(eq(dispositivosCaja.cajaId, caja.id), isNull(dispositivosCaja.revocadoEn)))
      .for('update')
    if (actual && !datos.reemplazar) {
      throw new ApiError(
        409,
        'caja_ocupada',
        `${caja.nombre} ya tiene una PC vinculada. Si esta PC la reemplaza, elegí «Reemplazar PC».`,
      )
    }
    if (actual) {
      await tx
        .update(dispositivosCaja)
        .set({ revocadoEn: ctx.ahora, revocadoPor: actor.perfilId })
        .where(eq(dispositivosCaja.id, actual.id))
    }
    try {
      await tx.insert(dispositivosCaja).values({
        comercioId: actor.comercioId,
        cajaId: caja.id,
        tokenHash: hashToken(token),
        nombreEquipo: datos.nombreEquipo?.slice(0, 100) ?? null,
        vinculadoPor: actor.perfilId,
        creadoEn: ctx.ahora,
      })
    } catch (err) {
      // Two PCs linking the same caja at once: one-active-device unique index.
      const e = err as { code?: string; cause?: { code?: string } }
      if ((e.cause?.code ?? e.code) === '23505') {
        throw new ApiError(409, 'caja_ocupada', `${caja.nombre} ya tiene una PC vinculada.`)
      }
      throw err
    }
    if (datos.versionApp) {
      await tx
        .update(cajas)
        .set({ versionApp: datos.versionApp.slice(0, 20) })
        .where(eq(cajas.id, caja.id))
    }
    await tx.insert(eventosPanel).values({
      tipo: actual ? 'caja_pc_reemplazada' : 'caja_vinculada',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: {
        cajaId: caja.id,
        sedeId: caja.sedeId,
        nombreEquipo: datos.nombreEquipo,
        dispositivoAnterior: actual?.id ?? null,
      },
      ip: ctx.ip,
      userAgent: ctx.userAgent?.slice(0, 300) ?? null,
      createdAt: ctx.ahora,
    })
  })
  return {
    token,
    sedeId: caja.sedeId,
    cajaId: caja.id,
    descarga: await descargaInicial(db, actor.comercioId, caja.sedeId),
  }
}

/** App version from the caja's User-Agent (`KioscoPOS/0.5.0`, set in servidor.rs). */
export function versionDeUserAgent(ua: string | null): string | null {
  return /^KioscoPOS\/([0-9A-Za-z.+-]{1,20})$/.exec(ua ?? '')?.[1] ?? null
}

/**
 * Last contact of the PC (the panel shows it as "última sincronización"), at most every
 * 30 s, and its app version (written only when it changes).
 */
export async function marcarUso(db: DbLike, caja: Dispositivo, versionApp: string | null) {
  if (versionApp) {
    await db
      .update(cajas)
      .set({ versionApp })
      .where(
        and(eq(cajas.id, caja.cajaId), sql`${cajas.versionApp} is distinct from ${versionApp}`),
      )
  }
  await marcarUltimoUso(db, caja.dispositivoId)
}

async function marcarUltimoUso(db: DbLike, dispositivoId: string) {
  await db
    .update(dispositivosCaja)
    .set({ ultimoUsoEn: sql`now()` })
    .where(
      and(
        eq(dispositivosCaja.id, dispositivoId),
        or(
          isNull(dispositivosCaja.ultimoUsoEn),
          sql`${dispositivosCaja.ultimoUsoEn} < now() - interval '30 seconds'`,
        ),
      ),
    )
}

const entero = (v: string | null) => {
  const n = Number(v)
  return Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000_000 ? n : 0
}
const textoCorto = (v: string | null) => (v ? v.slice(0, 300) : null)

/**
 * The caja's queue state, sent in the pull's query (`cola=1&pendientes=…`); null when the
 * app doesn't send it (older than 0.8.1).
 */
export function estadoColaDeQuery(q: URLSearchParams): EstadoColaCaja | null {
  if (q.get('cola') !== '1') return null
  return {
    pendientes: entero(q.get('pendientes')),
    conError: entero(q.get('con_error')),
    ultimoError: textoCorto(q.get('ultimo_error')),
    erroresPull: entero(q.get('errores_pull')),
    ultimoErrorPull: textoCorto(q.get('ultimo_error_pull')),
  }
}

/** Stores the caja's queue state (written only when it changes). */
export async function guardarEstadoCola(db: DbLike, caja: Dispositivo, e: EstadoColaCaja) {
  const json = JSON.stringify(e)
  await db
    .update(dispositivosCaja)
    .set({ estadoCola: e })
    .where(
      and(
        eq(dispositivosCaja.id, caja.dispositivoId),
        sql`${dispositivosCaja.estadoCola} is distinct from ${json}::jsonb`,
      ),
    )
}
