/**
 * Local side of the sync (F2.2): outbox batches for POST /api/sync/push and applying what
 * GET /api/sync/pull brings. Pure database logic, tested with `createTestDb`.
 *
 * - Push sends the CURRENT local row of each outbox entry (not the stored snapshot): it's
 *   always complete and the latest, and several changes of a row go once.
 * - Pull never overwrites a row with a local change not yet sent: that change goes up
 *   first and the server decides ("last change wins").
 */
import { numeroTicket, SIN_PIN } from '@kiosco/shared'
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  getTableName,
  inArray,
  isNotNull,
  isNull,
  lte,
  max,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import type { Db } from '../db/proxy'
import * as s from '../db/schema'
import { CLAVE_ULTIMO_SERVIDOR, filaSql, iso } from '../db/repos/comun'
import { valorConfigSql } from '../db/repos/config'

export const MAX_LOTE_PUSH = 200

/** Outbox `tabla` (server name) → local table. */
const LOCALES: Record<string, SQLiteTable> = {
  comercios: s.comercio,
  sedes: s.sedes,
  cajas: s.cajas,
  perfiles: s.perfiles,
  perfil_sedes: s.perfilSedes,
  categorias: s.categorias,
  proveedores: s.proveedores,
  productos: s.productos,
  producto_sede: s.productoSede,
  producto_codigos: s.productoCodigos,
  historial_precios: s.historialPrecios,
  config: s.config,
  turnos: s.turnos,
  arqueos_caja: s.arqueosCaja,
  movimientos_caja: s.movimientosCaja,
  ventas: s.ventas,
  venta_items: s.ventaItems,
  venta_pagos: s.ventaPagos,
  envios: s.envios,
  envio_items: s.envioItems,
  recepciones: s.recepciones,
  movimientos_stock: s.movimientosStock,
  eventos_seguridad: s.eventosSeguridad,
  vales: s.vales,
  cobros_vale: s.cobrosVale,
  comprobantes: s.comprobantes,
}

/** What the server sends, in dependency order (same list as apps/web sync/tablas.ts). */
export const TABLAS_PULL = [
  'comercios',
  'sedes',
  'cajas',
  'perfiles',
  'perfil_sedes',
  'categorias',
  'proveedores',
  'productos',
  'producto_sede',
  'producto_codigos',
  'historial_precios',
  'config',
  'envios',
  'envio_items',
  'recepciones',
  'movimientos_stock',
  'vales',
  'cobros_vale',
  // Invoices and credit notes of the sede (written only by the server).
  'comprobantes',
] as const

/** Never updated once written: a pulled copy is inserted once. */
const SOLO_AGREGAR = new Set([
  'historial_precios',
  'movimientos_stock',
  'vales',
  'cobros_vale',
  'envio_items',
  'recepciones',
])

type Fila = Record<string, unknown>
type Columnas = Record<string, SQLiteColumn>

const cols = (t: SQLiteTable) => getTableColumns(t) as Columnas
function columnaClave(tabla: string, t: SQLiteTable): SQLiteColumn {
  const c = cols(t)[tabla === 'config' ? 'clave' : 'id']
  if (!c) throw new Error(`Tabla sin clave: ${tabla}`)
  return c
}

function local(tabla: string): SQLiteTable {
  const t = LOCALES[tabla]
  if (!t) throw new Error(`Tabla desconocida: ${tabla}`)
  return t
}

// ---------------------------------------------------------------------------
// Push
// ---------------------------------------------------------------------------

export interface CambioPush {
  /** Outbox id of the first entry of that row in the batch. */
  id: string
  tabla: string
  fila: Fila
}

export interface LotePush {
  cambios: CambioPush[]
  /** Outbox id sent → every outbox entry of the same row in this batch. */
  entradas: Map<string, string[]>
}

/** Ready outbox entries (not sent, retry time reached), oldest first, deduplicated by row. */
export async function armarLotePush(
  db: Db,
  ahora = new Date(),
  limite = MAX_LOTE_PUSH,
): Promise<LotePush> {
  const pendientes = await db
    .select({
      id: s.outbox.id,
      tabla: s.outbox.tabla,
      entidadId: s.outbox.entidadId,
      payload: s.outbox.payload,
    })
    .from(s.outbox)
    .where(
      and(
        isNull(s.outbox.enviadoEn),
        or(isNull(s.outbox.proximoIntentoEn), lte(s.outbox.proximoIntentoEn, iso(ahora))),
      ),
    )
    // Insertion order: a sale goes before its items (FKs on the server).
    .orderBy(sql`rowid`)
    .limit(limite)

  // Current rows, one query per table.
  const actuales = new Map<string, Fila>()
  const porTabla = new Map<string, string[]>()
  for (const p of pendientes) {
    if (LOCALES[p.tabla]) porTabla.set(p.tabla, [...(porTabla.get(p.tabla) ?? []), p.entidadId])
  }
  for (const [tabla, ids] of porTabla) {
    const t = local(tabla)
    const clave = columnaClave(tabla, t)
    const filas = (await db
      .select()
      .from(t)
      .where(inArray(clave, [...new Set(ids)]))) as Fila[]
    const k = tabla === 'config' ? 'clave' : 'id'
    for (const f of filas) actuales.set(`${tabla}:${String(f[k])}`, filaSql(t, f))
  }

  const cambios: CambioPush[] = []
  const entradas = new Map<string, string[]>()
  const primera = new Map<string, string>()
  for (const p of pendientes) {
    const k = `${p.tabla}:${p.entidadId}`
    const ya = primera.get(k)
    if (ya) {
      entradas.get(ya)?.push(p.id)
      continue
    }
    primera.set(k, p.id)
    entradas.set(p.id, [p.id])
    cambios.push({ id: p.id, tabla: p.tabla, fila: actuales.get(k) ?? (p.payload as Fila) })
  }
  return { cambios, entradas }
}

export interface ResultadoPush {
  aceptados: string[]
  rechazados: { id: string; codigo: string; motivo: string }[]
}

export async function marcarResultadoPush(
  db: Db,
  lote: LotePush,
  r: ResultadoPush,
  ahora = new Date(),
): Promise<void> {
  const ops = []
  const enviados = r.aceptados.flatMap((id) => lote.entradas.get(id) ?? [])
  if (enviados.length) {
    ops.push(
      db
        .update(s.outbox)
        .set({ enviadoEn: iso(ahora) })
        .where(inArray(s.outbox.id, enviados)),
    )
  }
  for (const x of r.rechazados) {
    const ids = lote.entradas.get(x.id) ?? []
    if (!ids.length) continue
    ops.push(
      db
        .update(s.outbox)
        .set({
          intentos: sql`${s.outbox.intentos} + 1`,
          ultimoError: `${x.codigo}: ${x.motivo}`.slice(0, 500),
          // Retry in 30 s, 1 min, 2 min… up to 30 min (intentos is the value before this one).
          proximoIntentoEn: sql`strftime('%Y-%m-%dT%H:%M:%fZ', ${iso(ahora)}, '+' || (min(30 * (1 << max(0, ${s.outbox.intentos})), 1800)) || ' seconds')`,
        })
        .where(inArray(s.outbox.id, ids)),
    )
  }
  if (ops.length) await db.batch(ops as [(typeof ops)[number], ...typeof ops])
}

// ---------------------------------------------------------------------------
// Pull
// ---------------------------------------------------------------------------

export type CambiosPull = Partial<Record<(typeof TABLAS_PULL)[number], Fila[]>>

export interface ResultadoAplicar {
  aplicadas: number
  /** Rows the local database refused (e.g. a duplicate name); the rest went in. */
  errores: { tabla: string; id: string; error: string }[]
}

/** Server row (SQL column names) → Drizzle values of the local table. */
function aLocal(tabla: string, t: SQLiteTable, fila: Fila): Fila {
  const v: Fila = {}
  for (const [k, col] of Object.entries(cols(t))) {
    if (col.name in fila) v[k] = fila[col.name]
  }
  if (tabla === 'perfiles' && (v.pinHash === null || v.pinHash === undefined)) v.pinHash = SIN_PIN
  if (tabla === 'config') v.valor = valorConfigSql(v.valor)
  // Another caja's movement: its sale/purchase isn't in this PC; only the quantity matters
  // (its reception is: recepciones come down before movimientos_stock).
  if (tabla === 'movimientos_stock') Object.assign(v, { ventaId: null, compraId: null })
  // A pulled vale payment's shift isn't in this PC (the ones made here are already local).
  if (tabla === 'cobros_vale') v.turnoId = null
  return v
}

function upsert(db: Db, tabla: string, t: SQLiteTable, fila: Fila) {
  const v = aLocal(tabla, t, fila)
  const clave = columnaClave(tabla, t)
  const insert = db.insert(t).values(v as never)
  if (SOLO_AGREGAR.has(tabla)) return insert.onConflictDoNothing({ target: clave })
  const set: Record<string, SQL> = {}
  for (const [k, col] of Object.entries(cols(t))) {
    if (k in v && col.name !== clave.name) set[k] = sql.raw(`excluded."${col.name}"`)
  }
  const nombre = sql.identifier(getTableName(t))
  return insert.onConflictDoUpdate({
    target: clave,
    set,
    setWhere: sql`excluded.updated_at >= ${nombre}.updated_at`,
  })
}

/** Applies one pull page. Rows with a local change pending upload are skipped. */
export async function aplicarPull(db: Db, cambios: CambiosPull): Promise<ResultadoAplicar> {
  const pendientes = new Set(
    (
      await db
        .select({ tabla: s.outbox.tabla, id: s.outbox.entidadId })
        .from(s.outbox)
        .where(isNull(s.outbox.enviadoEn))
    ).map((p) => `${p.tabla}:${p.id}`),
  )
  const ops: { tabla: string; id: string; op: ReturnType<typeof upsert> }[] = []
  for (const tabla of TABLAS_PULL) {
    const t = local(tabla)
    for (const fila of cambios[tabla] ?? []) {
      const id = String(tabla === 'config' ? fila.clave : fila.id)
      if (pendientes.has(`${tabla}:${id}`)) continue
      ops.push({ tabla, id, op: upsert(db, tabla, t, fila) })
    }
  }
  if (!ops.length) return { aplicadas: 0, errores: [] }
  try {
    await db.batch(ops.map((o) => o.op) as [ReturnType<typeof upsert>])
    return { aplicadas: ops.length, errores: [] }
  } catch {
    // Some row clashes locally: apply one by one so the rest still go in.
    const errores: ResultadoAplicar['errores'] = []
    for (const o of ops) {
      try {
        await o.op
      } catch (e) {
        errores.push({
          tabla: o.tabla,
          id: o.id,
          error: e instanceof Error ? e.message : String(e),
        })
      }
    }
    return { aplicadas: ops.length - errores.length, errores }
  }
}

export interface UltimosNumeros {
  turno: number
  venta: number
}

/**
 * Stores the server's highest shift / sale numbers of this caja, so new ones follow them.
 * A shift or sale made here before knowing them (a PC that replaced another one) may have
 * taken a number the server already has. The server never accepted it, so it gets the next
 * free one (a sale's vale too; its printed ticket keeps the old number, a reprint shows the
 * new one) and everything waiting is retried right away. Returns how many were renumbered.
 */
export async function aplicarUltimosNumeros(db: Db, u: UltimosNumeros): Promise<number> {
  await db.batch([
    guardarSync(db, CLAVE_ULTIMO_SERVIDOR.turnos, String(u.turno)),
    guardarSync(db, CLAVE_ULTIMO_SERVIDOR.ventas, String(u.venta)),
  ])
  const sinSubir = (tabla: 'turnos' | 'ventas') =>
    db
      .select({ id: s.outbox.entidadId })
      .from(s.outbox)
      .where(and(eq(s.outbox.tabla, tabla), isNull(s.outbox.enviadoEn)))

  const turnos = await db
    .select({ id: s.turnos.id, cajaId: s.turnos.cajaId })
    .from(s.turnos)
    .where(and(lte(s.turnos.numero, u.turno), inArray(s.turnos.id, sinSubir('turnos'))))
    .orderBy(asc(s.turnos.numero))
  const ventas = await db
    .select({
      id: s.ventas.id,
      cajaId: s.ventas.cajaId,
      cajaNumero: s.cajas.numero,
      sedeCodigo: s.sedes.codigo,
    })
    .from(s.ventas)
    .innerJoin(s.cajas, eq(s.cajas.id, s.ventas.cajaId))
    .innerJoin(s.sedes, eq(s.sedes.id, s.ventas.sedeId))
    .where(and(lte(s.ventas.numero, u.venta), inArray(s.ventas.id, sinSubir('ventas'))))
    .orderBy(asc(s.ventas.numero))
  if (!turnos.length && !ventas.length) return 0

  const ops = []
  if (turnos[0]) {
    const [m] = await db
      .select({ n: max(s.turnos.numero) })
      .from(s.turnos)
      .where(eq(s.turnos.cajaId, turnos[0].cajaId))
    let n = Math.max(u.turno, m?.n ?? 0) + 1
    for (const t of turnos) {
      ops.push(db.update(s.turnos).set({ numero: n++ }).where(eq(s.turnos.id, t.id)))
    }
  }
  if (ventas[0]) {
    const [m] = await db
      .select({ n: max(s.ventas.numero) })
      .from(s.ventas)
      .where(eq(s.ventas.cajaId, ventas[0].cajaId))
    let n = Math.max(u.venta, m?.n ?? 0) + 1
    for (const v of ventas) {
      const numero = n++
      ops.push(
        db.update(s.ventas).set({ numero }).where(eq(s.ventas.id, v.id)),
        db
          .update(s.vales)
          .set({ numero: numeroTicket(v.sedeCodigo, v.cajaNumero, numero) })
          .where(eq(s.vales.ventaId, v.id)),
      )
    }
  }
  // Their items, payments and stock movements failed only because the parent was missing.
  ops.push(
    db
      .update(s.outbox)
      .set({ intentos: 0, ultimoError: null, proximoIntentoEn: null })
      .where(isNull(s.outbox.enviadoEn)),
  )
  await db.batch(ops as [(typeof ops)[number], ...typeof ops])
  return turnos.length + ventas.length
}

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------

export type ClaveSync =
  | 'pull_cursor'
  | 'ultimo_ok'
  | 'errores_pull'
  | (typeof CLAVE_ULTIMO_SERVIDOR)[keyof typeof CLAVE_ULTIMO_SERVIDOR]

export async function leerSync(db: Db, clave: ClaveSync): Promise<string | null> {
  const r = await db
    .select({ valor: s.syncState.valor })
    .from(s.syncState)
    .where(eq(s.syncState.clave, clave))
    .get()
  return r?.valor ?? null
}

export function guardarSync(db: Db, clave: ClaveSync, valor: string) {
  return db
    .insert(s.syncState)
    .values({ clave, valor })
    .onConflictDoUpdate({ target: s.syncState.clave, set: { valor } })
}

export interface EstadoCola {
  pendientes: number
  /** Entries the server rejected (retrying), with the latest reason. */
  conError: number
  ultimoError: string | null
}

export async function estadoCola(db: Db): Promise<EstadoCola> {
  const r = await db.get<[number, number, string | null]>(sql`
    select count(*),
           count(ultimo_error),
           (select ultimo_error from outbox
             where enviado_en is null and ultimo_error is not null
             order by rowid desc limit 1)
      from outbox where enviado_en is null`)
  return { pendientes: r?.[0] ?? 0, conError: r?.[1] ?? 0, ultimoError: r?.[2] ?? null }
}

/** One upload the server keeps rejecting (outbox entry, not yet sent, with a last error). */
export interface ErrorPush {
  id: string
  tabla: string
  entidadId: string
  intentos: number
  proximoIntentoEn: string | null
  ultimoError: string
  createdAt: string
}

/** One row the last pull could not apply locally (from sync_state 'errores_pull'). */
export interface ErrorPull {
  tabla: string
  id: string
  error: string
}

export interface DetalleErroresSync {
  push: ErrorPush[]
  pull: ErrorPull[]
}

/**
 * Detail behind the footer's "N con error": the uploads the server rejected (still in the
 * outbox, retrying) and the rows the last pull could not apply. For the admin screen.
 */
export async function detalleErroresSync(db: Db): Promise<DetalleErroresSync> {
  const push = await db
    .select({
      id: s.outbox.id,
      tabla: s.outbox.tabla,
      entidadId: s.outbox.entidadId,
      intentos: s.outbox.intentos,
      proximoIntentoEn: s.outbox.proximoIntentoEn,
      ultimoError: s.outbox.ultimoError,
      createdAt: s.outbox.createdAt,
    })
    .from(s.outbox)
    .where(and(isNull(s.outbox.enviadoEn), isNotNull(s.outbox.ultimoError)))
    .orderBy(desc(s.outbox.createdAt))
    .all()

  let pull: ErrorPull[] = []
  const guardado = await leerSync(db, 'errores_pull')
  if (guardado) {
    try {
      const parsed: unknown = JSON.parse(guardado)
      if (Array.isArray(parsed)) pull = parsed as ErrorPull[]
    } catch {
      // A corrupt value just means no pull errors to show.
    }
  }

  return {
    push: push.map((p) => ({ ...p, ultimoError: p.ultimoError ?? '' })),
    pull,
  }
}
