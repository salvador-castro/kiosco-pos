/**
 * POST /api/sync/push: a caja uploads its outbox. Each change runs in its own savepoint,
 * so one bad row is rejected (with a reason the caja shows) without losing the rest.
 * Idempotent: sending the same change twice leaves the same result.
 */
import { and, eq, getTableColumns, getTableName, sql, type SQL } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import { z } from 'zod'
import { errorPg } from '../db/errores'
import { envios, perfiles, turnos, ventas } from '../db/schema'
import type { DbLike } from '../db/tipo'
import type { Dispositivo } from '../panel/vincular'
import { TABLAS_PUSH, type TablaPush } from './tablas'

export const MAX_LOTE_PUSH = 200

export const pushSchema = z.object({
  cambios: z
    .array(
      z.object({
        /** Outbox row id (the caja marks it as sent). */
        id: z.string().min(1).max(64),
        tabla: z.string().min(1).max(64),
        fila: z.record(z.string(), z.unknown()),
      }),
    )
    .max(MAX_LOTE_PUSH),
})
export type PushBody = z.infer<typeof pushSchema>

export type CodigoRechazo =
  | 'tabla_desconocida'
  | 'invalido'
  | 'ajeno'
  | 'referencia_faltante'
  | 'duplicado'
  | 'perfil_del_panel'
  | 'error'

export interface Rechazo {
  id: string
  codigo: CodigoRechazo
  motivo: string
}

export interface ResultadoPush {
  aceptados: string[]
  rechazados: Rechazo[]
}

class Rechazado extends Error {
  constructor(
    readonly codigo: CodigoRechazo,
    motivo: string,
  ) {
    super(motivo)
  }
}

type Columnas = Record<string, PgColumn>
const columnasCache = new WeakMap<PgTable, { porNombre: Map<string, string>; cols: Columnas }>()

/** SQL column name → Drizzle key, per table. */
function columnas(t: PgTable) {
  let c = columnasCache.get(t)
  if (!c) {
    const cols = getTableColumns(t) as Columnas
    c = { cols, porNombre: new Map(Object.entries(cols).map(([k, col]) => [col.name, k])) }
    columnasCache.set(t, c)
  }
  return c
}

const NO_SE_ACTUALIZAN = new Set(['id', 'comercio_id', 'created_at', 'clave'])

function mensajeZod(e: z.ZodError) {
  const i = e.issues[0]
  return i ? `${i.path.join('.') || 'fila'}: ${i.message}` : 'Fila inválida'
}

async function ventaOTurnoDeLaCaja(
  db: DbLike,
  caja: Dispositivo,
  tabla: 'venta' | 'turno',
  id: string,
) {
  const t = tabla === 'venta' ? ventas : turnos
  const [r] = await db
    .select({ cajaId: t.cajaId })
    .from(t)
    .where(and(eq(t.id, id), eq(t.comercioId, caja.comercioId)))
  if (!r) throw new Rechazado('referencia_faltante', `La ${tabla} ${id} todavía no llegó`)
  if (r.cajaId !== caja.cajaId) throw new Rechazado('ajeno', `La ${tabla} es de otra caja`)
}

/** Checks that the row belongs to this caja (scope) before writing it. */
async function validarAlcance(
  db: DbLike,
  caja: Dispositivo,
  tabla: string,
  def: TablaPush,
  fila: Record<string, unknown>,
) {
  if (tabla === 'comercios' && fila.id !== caja.comercioId) {
    throw new Rechazado('ajeno', 'El comercio no es el de esta caja')
  }
  if (def.alcance === 'caja') {
    if (fila.sede_id !== caja.sedeId) throw new Rechazado('ajeno', 'La sede no es la de esta caja')
    if (fila.caja_id !== undefined && fila.caja_id !== null && fila.caja_id !== caja.cajaId) {
      throw new Rechazado('ajeno', 'La fila es de otra caja')
    }
  }
  if (def.alcance === 'venta') await ventaOTurnoDeLaCaja(db, caja, 'venta', String(fila.venta_id))
  if (def.alcance === 'turno') await ventaOTurnoDeLaCaja(db, caja, 'turno', String(fila.turno_id))
  // A vale belongs to a sale of this caja; a vale payment, to a shift of this caja (the
  // vale itself may be from any caja of the comercio: the composite FK checks that).
  if (tabla === 'vales') await ventaOTurnoDeLaCaja(db, caja, 'venta', String(fila.venta_id))
  if (tabla === 'cobros_vale') {
    await ventaOTurnoDeLaCaja(db, caja, 'turno', String(fila.turno_id))
  }
  if (tabla === 'recepciones') {
    const [e] = await db
      .select({ sedeId: envios.sedeId, estado: envios.estado })
      .from(envios)
      .where(and(eq(envios.id, String(fila.envio_id)), eq(envios.comercioId, caja.comercioId)))
    if (!e) throw new Rechazado('referencia_faltante', 'El envío no existe')
    if (e.sedeId !== caja.sedeId) throw new Rechazado('ajeno', 'El envío es de otra sede')
    if (e.estado === 'anulado') throw new Rechazado('invalido', 'El envío fue anulado')
  }
  if (tabla === 'perfiles') {
    // Panel accounts (with email): a caja can change their name or PIN, not their role,
    // nor disable or delete them (only from the panel).
    const [p] = await db
      .select({ email: perfiles.email, rol: perfiles.rol, comercioId: perfiles.comercioId })
      .from(perfiles)
      .where(eq(perfiles.id, String(fila.id)))
    if (
      p?.email &&
      p.comercioId === caja.comercioId &&
      (p.rol !== fila.rol || fila.deleted_at !== null || fila.activo !== true)
    ) {
      throw new Rechazado(
        'perfil_del_panel',
        'El rol, la baja o la desactivación de un usuario del panel se cambian desde el panel web',
      )
    }
  }
}

/** Whether an existing row with that key is of this comercio (and this caja, for operations). */
async function esPropia(
  db: DbLike,
  caja: Dispositivo,
  tabla: string,
  def: TablaPush,
  clave: SQL,
): Promise<boolean> {
  const { cols } = columnas(def.pg)
  const condiciones: SQL[] = [clave]
  if (tabla === 'comercios') return true // already checked: id = the caja's comercio
  condiciones.push(eq(cols.comercioId!, caja.comercioId))
  if (def.alcance === 'caja' && cols.cajaId && tabla !== 'movimientos_stock') {
    condiciones.push(eq(cols.cajaId, caja.cajaId))
  }
  const r = await db
    .select({ x: sql`1` })
    .from(def.pg)
    .where(and(...condiciones))
  return r.length > 0
}

async function aplicar(db: DbLike, caja: Dispositivo, tabla: string, filaCruda: unknown) {
  const def = TABLAS_PUSH[tabla]
  if (!def) throw new Rechazado('tabla_desconocida', `Tabla desconocida: ${tabla}`)
  const parsed = def.campos.safeParse(filaCruda)
  if (!parsed.success) throw new Rechazado('invalido', mensajeZod(parsed.error))
  const fila = parsed.data as Record<string, unknown>
  await validarAlcance(db, caja, tabla, def, fila)

  const { cols, porNombre } = columnas(def.pg)
  const valores: Record<string, unknown> = {}
  for (const [nombre, v] of Object.entries(fila)) {
    const k = porNombre.get(nombre)
    if (k) valores[k] = v
  }
  if (cols.comercioId) valores.comercioId = caja.comercioId

  const esConfig = tabla === 'config'
  const objetivo = esConfig ? [cols.comercioId!, cols.clave!] : [cols.id!]
  const clave = esConfig
    ? and(eq(cols.comercioId!, caja.comercioId), eq(cols.clave!, String(fila.clave)))!
    : eq(cols.id!, String(fila.id))

  const insert = db.insert(def.pg).values(valores)
  let escritas: unknown[]
  if (def.modo === 'insertar') {
    escritas = await insert.onConflictDoNothing({ target: objetivo }).returning({ x: sql`1` })
  } else {
    const set: Record<string, SQL> = {}
    for (const nombre of Object.keys(fila)) {
      const k = porNombre.get(nombre)
      if (k && !NO_SE_ACTUALIZAN.has(nombre)) set[k] = sql.raw(`excluded."${nombre}"`)
    }
    const tablaSql = sql.identifier(getTableName(def.pg))
    const condiciones: SQL[] = [sql`excluded.updated_at > ${tablaSql}.updated_at`]
    if (cols.comercioId) condiciones.push(sql`${tablaSql}.comercio_id = excluded.comercio_id`)
    if (def.alcance === 'caja') condiciones.push(sql`${tablaSql}.caja_id = excluded.caja_id`)
    escritas = await insert
      .onConflictDoUpdate({ target: objetivo, set, setWhere: and(...condiciones) })
      .returning({ x: sql`1` })
  }
  // A new reception marks its envío as received (the cajas of the sede get it in the pull).
  if (tabla === 'recepciones' && escritas.length > 0) {
    await db
      .update(envios)
      .set({
        estado: 'recibido',
        recibidoEn: fila.created_at as Date,
        recibidoPor: String(fila.perfil_id),
      })
      .where(and(eq(envios.id, String(fila.envio_id)), eq(envios.comercioId, caja.comercioId)))
  }
  // Nothing written: a repeated or older change (fine), or someone else's id (rejected).
  if (escritas.length === 0 && !(await esPropia(db, caja, tabla, def, clave))) {
    throw new Rechazado('ajeno', 'El id ya existe en otro comercio o caja')
  }
}

function rechazoDeError(err: unknown): { codigo: CodigoRechazo; motivo: string } | null {
  if (err instanceof Rechazado) return { codigo: err.codigo, motivo: err.message }
  const pg = errorPg(err)
  if (!pg) return null
  if (pg.code === '23505') {
    return { codigo: 'duplicado', motivo: `Ya existe otro registro igual (${pg.restriccion})` }
  }
  if (pg.code === '23503') {
    return {
      codigo: 'referencia_faltante',
      motivo: `Falta un registro relacionado (${pg.restriccion})`,
    }
  }
  if (pg.code.startsWith('23') || pg.code.startsWith('22')) {
    return { codigo: 'invalido', motivo: `Datos inválidos (${pg.restriccion || pg.code})` }
  }
  if (pg.code === '42501')
    return { codigo: 'invalido', motivo: 'El registro no se puede modificar' }
  return null
}

export async function procesarPush(
  db: DbLike,
  caja: Dispositivo,
  { cambios }: PushBody,
): Promise<ResultadoPush> {
  const resultado: ResultadoPush = { aceptados: [], rechazados: [] }
  await db.transaction(async (tx) => {
    for (const c of cambios) {
      try {
        await tx.transaction((sp) => aplicar(sp as DbLike, caja, c.tabla, c.fila))
        resultado.aceptados.push(c.id)
      } catch (err) {
        const r = rechazoDeError(err)
        if (!r) throw err
        resultado.rechazados.push({ id: c.id, ...r })
      }
    }
  })
  return resultado
}
