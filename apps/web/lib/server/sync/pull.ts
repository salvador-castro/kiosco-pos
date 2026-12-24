/**
 * GET /api/sync/pull: what changed for this caja since its cursor.
 *
 * The cursor is a transaction id (`cambio_tx`, set by the `marcar_cambio` trigger). Each
 * round reads the rows written by transactions in [desde, hasta), where `hasta` is the
 * oldest transaction still running: everything below it has finished, so a row
 * committed late is never skipped. Pages go table by table, ordered by (cambio_tx, id).
 *
 * Every user is sent (rows reference them), without email; those without a PIN arrive with
 * `pin_hash: null` and can't log into the caja.
 */
import { and, eq, getTableColumns, sql, type SQL } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import { z } from 'zod'
import { ApiError } from '../auth'
import * as s from '../db/schema'
import type { DbLike } from '../db/tipo'
import type { Dispositivo } from '../panel/vincular'
import { TABLAS_PULL, type TablaPull } from './tablas'

export const MAX_FILAS_PULL = 500

const PG: Record<TablaPull, PgTable> = {
  comercios: s.comercios,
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
  envios: s.envios,
  envio_items: s.envioItems,
  recepciones: s.recepciones,
  movimientos_stock: s.movimientosStock,
  vales: s.vales,
  cobros_vale: s.cobrosVale,
  comprobantes: s.comprobantes,
}

/** Server-only columns that never reach a caja. */
const OCULTAS = new Set([
  'comercio_id',
  'cambio_tx',
  'email',
  'ambiente',
  'ultimo_sync',
  'intentos',
  'proximo_intento',
])

const cursorSchema = z.object({
  /** Round: [d, h). h = 0 → start a new round from d. */
  d: z.number().int().min(0),
  h: z.number().int().min(0),
  /** Table index, and last (cambio_tx, key) sent of that table. */
  t: z.number().int().min(0),
  x: z.number().int(),
  i: z.string().max(64),
})
type Cursor = z.infer<typeof cursorSchema>

export const codificarCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString('base64url')

function leerCursor(texto: string | null): Cursor {
  if (!texto) return { d: 0, h: 0, t: 0, x: -1, i: '' }
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(texto, 'base64url').toString('utf8')))
  } catch {
    throw new ApiError(400, 'cursor_invalido', 'Cursor de sincronización inválido')
  }
}

type Fila = Record<string, unknown>

function filtro(tabla: TablaPull, cols: Record<string, PgColumn>, caja: Dispositivo): SQL {
  if (tabla === 'comercios') return eq(cols.id!, caja.comercioId)
  const base = eq(cols.comercioId!, caja.comercioId)
  // All stock of this sede, this caja's included: a replaced PC starts from an empty base
  // (the caja inserts movements with do-nothing, so the ones it has are kept).
  if (tabla === 'movimientos_stock') return and(base, eq(cols.sedeId!, caja.sedeId))!
  // Envíos, their items and receptions: only the sede's.
  if (
    tabla === 'envios' ||
    tabla === 'envio_items' ||
    tabla === 'recepciones' ||
    tabla === 'comprobantes'
  ) {
    return and(base, eq(cols.sedeId!, caja.sedeId))!
  }
  return base
}

export function serializar(tabla: TablaPull, cols: Record<string, PgColumn>, fila: Fila): Fila {
  const out: Fila = {}
  for (const [k, col] of Object.entries(cols)) {
    // A voucher keeps its environment: the caja marks test (homologación) ones on paper.
    if (OCULTAS.has(col.name) && !(tabla === 'comprobantes' && col.name === 'ambiente')) continue
    const v = fila[k]
    out[col.name] = v instanceof Date ? v.toISOString() : v
  }
  if (tabla === 'config') out.ambito = 'comercio'
  return out
}

export interface ResultadoPull {
  cambios: Partial<Record<TablaPull, Fila[]>>
  cursor: string
  /** false → there is more: call again right away with the new cursor. */
  completo: boolean
  /**
   * Highest shift and sale numbers the server has for this caja. Turnos and ventas don't
   * come down, so a PC that replaces another one numbers from here instead of from 1.
   */
  ultimos: { turno: number; venta: number }
}

async function ultimosNumeros(db: DbLike, caja: Dispositivo): Promise<ResultadoPull['ultimos']> {
  const max = async (t: typeof s.turnos | typeof s.ventas) => {
    const [r] = await db
      .select({ n: sql<string | null>`max(${t.numero})` })
      .from(t)
      .where(and(eq(t.comercioId, caja.comercioId), eq(t.cajaId, caja.cajaId)))
    return Number(r?.n ?? 0)
  }
  return { turno: await max(s.turnos), venta: await max(s.ventas) }
}

export async function procesarPull(
  db: DbLike,
  caja: Dispositivo,
  cursorTexto: string | null,
): Promise<ResultadoPull> {
  let c = leerCursor(cursorTexto)
  if (c.h === 0) {
    // Any one-row select works; the caja's comercio always exists.
    const [r] = await db
      .select({ h: sql<string>`pg_snapshot_xmin(pg_current_snapshot())::text` })
      .from(s.comercios)
      .where(eq(s.comercios.id, caja.comercioId))
    c = { d: c.d, h: Number(r!.h), t: 0, x: -1, i: '' }
  }
  const cambios: ResultadoPull['cambios'] = {}
  const ultimos = await ultimosNumeros(db, caja)
  let restante = MAX_FILAS_PULL

  for (let t = c.t; t < TABLAS_PULL.length; t++) {
    const tabla = TABLAS_PULL[t]!
    const pg = PG[tabla]
    const cols = getTableColumns(pg) as Record<string, PgColumn>
    const clave = tabla === 'config' ? cols.clave! : cols.id!
    const x = t === c.t ? c.x : -1
    const i = t === c.t ? c.i : ''
    const filas = (await db
      .select()
      .from(pg)
      .where(
        and(
          filtro(tabla, cols, caja),
          sql`${cols.cambioTx} >= ${c.d}`,
          sql`${cols.cambioTx} < ${c.h}`,
          sql`(${cols.cambioTx}, ${clave}::text) > (${x}, ${i})`,
        ),
      )
      .orderBy(cols.cambioTx!, sql`${clave}::text`)
      .limit(restante)) as Fila[]

    if (filas.length) cambios[tabla] = filas.map((f) => serializar(tabla, cols, f))
    restante -= filas.length
    if (restante === 0) {
      // Page full: maybe more rows of this table.
      const ultima = filas.at(-1)!
      const k = tabla === 'config' ? 'clave' : 'id'
      return {
        cambios,
        cursor: codificarCursor({ ...c, t, x: Number(ultima.cambioTx), i: String(ultima[k]) }),
        completo: false,
        ultimos,
      }
    }
  }
  // Round done: the next one starts where this one ended.
  return {
    cambios,
    cursor: codificarCursor({ d: c.h, h: 0, t: 0, x: -1, i: '' }),
    completo: true,
    ultimos,
  }
}
