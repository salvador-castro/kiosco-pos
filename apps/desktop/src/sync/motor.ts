/**
 * One sync round: upload the outbox, then download changes. The transport (Rust commands
 * in the app, a fake in tests) carries the device token; this side never sees it.
 */
import type { Db } from '../db/proxy'
import { iso } from '../db/repos/comun'
import {
  aplicarPull,
  armarLotePush,
  guardarSync,
  leerSync,
  marcarResultadoPush,
  type CambioPush,
  type CambiosPull,
  type ResultadoAplicar,
  type ResultadoPush,
  type UltimosNumeros,
  aplicarUltimosNumeros,
  estadoCola,
} from './repo'
import type { EstadoColaReporte } from '../lib/servidor'

export interface RespuestaPull {
  cambios: CambiosPull
  cursor: string
  completo: boolean
  /** Absent on a server older than 0.6.2. */
  ultimos?: UltimosNumeros
}

export interface TransporteSync {
  push(cambios: CambioPush[]): Promise<ResultadoPush>
  /** `cola`: the queue state, sent with the first page (the panel shows it). */
  pull(cursor: string | null, cola?: EstadoColaReporte): Promise<RespuestaPull>
}

export interface ResumenSync {
  enviados: number
  rechazados: number
  recibidos: number
  erroresPull: ResultadoAplicar['errores']
}

/** What's still waiting here, and the previous round's download errors. */
async function reporteCola(db: Db): Promise<EstadoColaReporte> {
  const c = await estadoCola(db)
  let errores: ResultadoAplicar['errores'] = []
  try {
    errores = JSON.parse((await leerSync(db, 'errores_pull')) ?? '[]') as typeof errores
  } catch {
    // unreadable: report none
  }
  const e = errores[0]
  return {
    pendientes: c.pendientes,
    conError: c.conError,
    ultimoError: c.ultimoError,
    erroresPull: errores.length,
    ultimoErrorPull: e ? `${e.tabla}: ${e.error}` : null,
  }
}

/** Batches / pages per round, so one round never runs forever. */
const MAX_LOTES = 10
const MAX_PAGINAS = 40

/**
 * One sync at a time per app: the background loop and an immediate upload (to invoice a
 * sale right away) never send the same outbox batch twice at once.
 */
let enCurso: Promise<unknown> = Promise.resolve()
function enSerie<T>(f: () => Promise<T>): Promise<T> {
  const p = enCurso.then(f, f)
  enCurso = p.catch(() => undefined)
  return p
}

async function subirPendientes(
  db: Db,
  transporte: Pick<TransporteSync, 'push'>,
  ahora: () => Date,
  r: ResumenSync,
) {
  for (let i = 0; i < MAX_LOTES; i++) {
    const lote = await armarLotePush(db, ahora())
    if (!lote.cambios.length) break
    const res = await transporte.push(lote.cambios)
    await marcarResultadoPush(db, lote, res, ahora())
    r.enviados += res.aceptados.length
    r.rechazados += res.rechazados.length
    if (res.aceptados.length === 0) break // everything left is waiting to retry
  }
}

/** Upload only (no download): what a just-made sale needs before asking for its invoice. */
export function subir(
  db: Db,
  transporte: Pick<TransporteSync, 'push'>,
  ahora: () => Date = () => new Date(),
): Promise<ResumenSync> {
  return enSerie(async () => {
    const r: ResumenSync = { enviados: 0, rechazados: 0, recibidos: 0, erroresPull: [] }
    await subirPendientes(db, transporte, ahora, r)
    return r
  })
}

export function sincronizar(
  db: Db,
  transporte: TransporteSync,
  ahora: () => Date = () => new Date(),
): Promise<ResumenSync> {
  return enSerie(() => sincronizarAhora(db, transporte, ahora))
}

async function sincronizarAhora(
  db: Db,
  transporte: TransporteSync,
  ahora: () => Date,
): Promise<ResumenSync> {
  const r: ResumenSync = { enviados: 0, rechazados: 0, recibidos: 0, erroresPull: [] }
  await subirPendientes(db, transporte, ahora, r)

  let cursor = await leerSync(db, 'pull_cursor')
  let ultimos: UltimosNumeros | undefined
  const cola = await reporteCola(db)
  for (let i = 0; i < MAX_PAGINAS; i++) {
    const page = await transporte.pull(cursor, i === 0 ? cola : undefined)
    const ap = await aplicarPull(db, page.cambios)
    r.recibidos += ap.aplicadas
    r.erroresPull.push(...ap.errores)
    cursor = page.cursor
    // The cursor moves only after the page is applied: a crash re-downloads it (idempotent).
    await guardarSync(db, 'pull_cursor', cursor)
    ultimos = page.ultimos ?? ultimos
    if (page.completo) break
  }
  if (ultimos) await aplicarUltimosNumeros(db, ultimos)

  await db.batch([
    guardarSync(db, 'ultimo_ok', iso(ahora())),
    guardarSync(db, 'errores_pull', JSON.stringify(r.erroresPull.slice(0, 20))),
  ])
  return r
}
