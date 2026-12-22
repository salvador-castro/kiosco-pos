/**
 * Cash shifts per employee (PROJECT_SPEC §6.4, bloque 7).
 *
 * - One open shift per caja; only its owner (`perfil_id`) sells and moves cash in it.
 * - Opening: the amount comes suggested by the previous shift's `efectivo_dejado`; a
 *   different confirmed amount stores the difference (and an optional reason).
 * - Cash movements: deposits are free (reason required); a cajero's withdrawal needs an
 *   encargado PIN (`retiro_autorizado`); never more than the expected cash.
 * - Closing (by the owner, or forced by encargado/dueño/admin or a cajero with PIN): blind
 *   count, cash left for the next shift, the rest as `retiro_cierre`; never with a cart in
 *   progress. Everything in one batch with its outbox rows.
 */
import {
  can,
  calculadoPorMedio,
  diferenciaApertura,
  efectivoCalculado,
  MEDIOS_PAGO,
  montoRetiroCierre,
  MOTIVO_RETIRO_CIERRE,
  newId,
  resolverArqueo,
  validarEfectivoDejado,
  validarRetiro,
  type DatosCalculoTurno,
  type DeclaracionArqueo,
  type MedioPago,
  type ResultadoArqueo,
  type TipoEventoSeguridad,
  type TipoMovimientoCaja,
} from '@kiosco/shared'
import { and, asc, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { emisorDeLaSede } from './sedes'
import type { Db } from '../proxy'
import {
  arqueosCaja,
  cajas,
  carritoActual,
  cobrosVale,
  sedes,
  eventosSeguridad,
  movimientosCaja,
  perfiles,
  turnos,
  ventaPagos,
  ventas,
} from '../schema'
import {
  ErrorNegocio,
  enSerie,
  exigirPermiso,
  insertEvento,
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
  /** Owner of the shift. */
  perfilId: string
  abiertoPor: string
}

/** The open shift of this caja, or null. */
export async function turnoAbierto(db: Db, cajaId: string): Promise<TurnoAbierto | null> {
  const t = await db
    .select({
      id: turnos.id,
      numero: turnos.numero,
      abiertoEn: turnos.abiertoEn,
      montoInicial: turnos.montoInicial,
      perfilId: turnos.perfilId,
      abiertoPor: perfiles.nombre,
    })
    .from(turnos)
    .innerJoin(perfiles, eq(perfiles.id, turnos.perfilId))
    .where(and(eq(turnos.cajaId, cajaId), eq(turnos.estado, 'abierto')))
    .get()
  return t ?? null
}

/** Cash left by the last closed shift of this caja (null if there was none). */
export async function montoSugerido(db: Db, cajaId: string): Promise<number | null> {
  const ultimo = await db
    .select({ efectivoDejado: turnos.efectivoDejado })
    .from(turnos)
    .where(and(eq(turnos.cajaId, cajaId), eq(turnos.estado, 'cerrado')))
    .orderBy(desc(turnos.numero))
    .get()
  return ultimo?.efectivoDejado ?? null
}

export interface AperturaTurno {
  montoInicial: number
  /** Optional reason when the confirmed amount differs from the suggested one. */
  motivoDiferencia?: string | null
}

/** Any role (`caja.abrir_cerrar`); the partial unique index rejects a double opening. */
export function abrirTurno(db: Db, actor: Actor, apertura: AperturaTurno, now = new Date()) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'caja.abrir_cerrar')
    const { montoInicial } = apertura
    if (!Number.isSafeInteger(montoInicial) || montoInicial < 0) {
      throw new ErrorNegocio('Monto inicial inválido')
    }
    if (await turnoAbierto(db, actor.cajaId)) {
      throw new ErrorNegocio('Ya hay un turno abierto en esta caja')
    }
    const sugerido = await montoSugerido(db, actor.cajaId)
    const diferencia = diferenciaApertura(sugerido, montoInicial)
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
      abiertoEn: iso(now),
      montoSugerido: sugerido,
      montoInicial,
      diferenciaApertura: diferencia,
      motivoDiferenciaApertura: diferencia !== 0 ? apertura.motivoDiferencia?.trim() || null : null,
      estado: 'abierto' as const,
      cerradoEn: null,
      perfilCierreId: null,
      cierreForzado: false,
      autorizadoCierrePor: null,
      diferencia: null,
      efectivoDejado: null,
      ...metaAlta(now),
    } satisfies typeof turnos.$inferInsert
    await db.batch([
      db.insert(turnos).values(fila),
      insertOutbox(db, 'turnos', fila.id, turnos, fila, now),
    ])
    return { id: fila.id, numero: fila.numero, diferencia }
  })
}

/** The open shift of the actor's caja, which must belong to the actor. */
async function turnoPropio(db: Db, actor: Actor): Promise<TurnoAbierto> {
  const turno = await turnoAbierto(db, actor.cajaId)
  if (!turno) throw new ErrorNegocio('No hay un turno abierto en esta caja')
  if (turno.perfilId !== actor.perfilId) {
    throw new ErrorNegocio(`El turno abierto es de ${turno.abiertoPor}: tiene que cerrarse primero`)
  }
  return turno
}

/** For the sales repository: selling requires being the shift owner. */
export const exigirTurnoPropio = turnoPropio

/** An authorizing perfil (PIN already checked by the dialog) must hold `permiso` here. */
async function exigirAutorizador(
  db: Db,
  actor: Actor,
  autorizadoPor: string,
  permiso: 'caja.modificar_precio' | 'turno.cierre_forzado',
) {
  await exigirPermiso(db, { ...actor, perfilId: autorizadoPor }, permiso).catch(() => {
    throw new ErrorNegocio('Quien autorizó no tiene permiso para esto en esta sede')
  })
}

// ---------------------------------------------------------------------------
// Expected amounts
// ---------------------------------------------------------------------------

export interface MovimientoCajaFila {
  id: string
  tipo: TipoMovimientoCaja
  monto: number
  motivo: string
  perfil: string
  autorizadoPor: string | null
  createdAt: string
}

async function datosCalculo(
  db: Db,
  turnoId: string,
): Promise<
  DatosCalculoTurno & {
    movimientosFilas: MovimientoCajaFila[]
  }
> {
  const turno = await db
    .select({ montoInicial: turnos.montoInicial })
    .from(turnos)
    .where(eq(turnos.id, turnoId))
    .get()
  if (!turno) throw new ErrorNegocio('El turno no existe')
  const cobros = await db
    .select({ medio: ventaPagos.medio, monto: sql<number>`sum(${ventaPagos.monto})` })
    .from(ventaPagos)
    .innerJoin(ventas, eq(ventas.id, ventaPagos.ventaId))
    .where(and(eq(ventas.turnoId, turnoId), eq(ventas.estado, 'completada')))
    .groupBy(ventaPagos.medio)
  const vales = await db
    .select({ medio: cobrosVale.medio, monto: sql<number>`sum(${cobrosVale.monto})` })
    .from(cobrosVale)
    .where(eq(cobrosVale.turnoId, turnoId))
    .groupBy(cobrosVale.medio)
  const autorizador = alias(perfiles, 'autorizador')
  const movimientosFilas = await db
    .select({
      id: movimientosCaja.id,
      tipo: movimientosCaja.tipo,
      monto: movimientosCaja.monto,
      motivo: movimientosCaja.motivo,
      perfil: perfiles.nombre,
      autorizadoPor: autorizador.nombre,
      createdAt: movimientosCaja.createdAt,
    })
    .from(movimientosCaja)
    .innerJoin(perfiles, eq(perfiles.id, movimientosCaja.perfilId))
    .leftJoin(autorizador, eq(autorizador.id, movimientosCaja.autorizadoPor))
    .where(eq(movimientosCaja.turnoId, turnoId))
    .orderBy(asc(movimientosCaja.createdAt))
  return {
    montoInicial: turno.montoInicial,
    cobrosPorMedio: Object.fromEntries(cobros.map((c) => [c.medio, c.monto])),
    cobrosVale: Object.fromEntries(vales.map((c) => [c.medio, c.monto])),
    movimientos: movimientosFilas,
    movimientosFilas,
  }
}

/** Cash that should be in the drawer right now (for the withdrawal check). */
export async function efectivoEnCaja(db: Db, turnoId: string): Promise<number> {
  return efectivoCalculado(await datosCalculo(db, turnoId))
}

// ---------------------------------------------------------------------------
// Cash movements
// ---------------------------------------------------------------------------

export interface MovimientoInput {
  tipo: 'retiro' | 'ingreso'
  monto: number
  motivo: string
  /** Encargado/dueño/admin who authorized a cajero's withdrawal. */
  autorizadoPor?: string | null
}

export function registrarMovimientoCaja(
  db: Db,
  actor: Actor,
  m: MovimientoInput,
  now = new Date(),
) {
  return enSerie(db, async () => {
    const rol = await exigirPermiso(db, actor, 'caja.abrir_cerrar')
    const turno = await turnoPropio(db, actor)
    const motivo = m.motivo.trim()
    if (motivo.length < 3) throw new ErrorNegocio('Escribí el motivo')
    if (!Number.isSafeInteger(m.monto) || m.monto <= 0) {
      throw new ErrorNegocio('Ingresá un monto mayor a cero')
    }

    let autorizadoPor: string | null = null
    if (m.tipo === 'retiro') {
      const error = validarRetiro(m.monto, await efectivoEnCaja(db, turno.id))
      if (error) throw new ErrorNegocio(error)
      if (!can({ rol }, 'caja.modificar_precio')) {
        if (!m.autorizadoPor)
          throw new ErrorNegocio('El retiro necesita autorización de un encargado')
        await exigirAutorizador(db, actor, m.autorizadoPor, 'caja.modificar_precio')
        autorizadoPor = m.autorizadoPor
      }
    }

    const fila = {
      id: newId(),
      sedeId: actor.sedeId,
      cajaId: actor.cajaId,
      turnoId: turno.id,
      tipo: m.tipo,
      monto: m.monto,
      motivo,
      perfilId: actor.perfilId,
      autorizadoPor,
      createdAt: iso(now),
    } satisfies typeof movimientosCaja.$inferInsert
    await db.batch([
      db.insert(movimientosCaja).values(fila),
      insertOutbox(db, 'movimientos_caja', fila.id, movimientosCaja, fila, now),
      ...(autorizadoPor
        ? insertEvento(
            db,
            actor,
            'retiro_autorizado',
            { movimiento_id: fila.id, monto: fila.monto, motivo },
            now,
            autorizadoPor,
            turno.id,
          )
        : []),
    ])
    return fila.id
  })
}

// ---------------------------------------------------------------------------
// Closing
// ---------------------------------------------------------------------------

export interface CierreInput {
  /** The shift being closed (guards against a stale screen). */
  turnoId: string
  declaracion: DeclaracionArqueo
  efectivoDejado: number
  /** Forced close by a cajero: encargado/dueño/admin who authorized it with their PIN. */
  autorizadoPor?: string | null
}

export interface ResultadoCierre {
  turnoId: string
  arqueo: ResultadoArqueo
  retiroCierre: number
  forzado: boolean
}

/**
 * Closes the open shift. The owner closes their own (`caja.abrir_cerrar`); anyone else
 * does a forced close (`turno.cierre_forzado`, or a cajero with an authorizing PIN).
 * The count is final: nothing here can be edited afterwards.
 */
export function cerrarTurno(db: Db, actor: Actor, c: CierreInput, now = new Date()) {
  return enSerie(db, async (): Promise<ResultadoCierre> => {
    const rol = await exigirPermiso(db, actor, 'caja.abrir_cerrar')
    const turno = await turnoAbierto(db, actor.cajaId)
    if (!turno || turno.id !== c.turnoId) {
      throw new ErrorNegocio('Ese turno ya no está abierto en esta caja')
    }
    const carrito = await db
      .select({ c: carritoActual.cajaId })
      .from(carritoActual)
      .where(eq(carritoActual.cajaId, actor.cajaId))
      .get()
    if (carrito) {
      throw new ErrorNegocio('Hay una venta en curso: cobrala o cancelala antes de cerrar el turno')
    }

    const forzado = turno.perfilId !== actor.perfilId
    let autorizadoCierrePor: string | null = null
    if (forzado) {
      if (can({ rol }, 'turno.cierre_forzado')) {
        await exigirPermiso(db, actor, 'turno.cierre_forzado')
      } else {
        if (!c.autorizadoPor) {
          throw new ErrorNegocio(
            'Cerrar el turno de otra persona necesita autorización de un encargado',
          )
        }
        await exigirAutorizador(db, actor, c.autorizadoPor, 'turno.cierre_forzado')
        autorizadoCierrePor = c.autorizadoPor
      }
    }

    const datos = await datosCalculo(db, turno.id)
    let arqueo: ResultadoArqueo
    try {
      arqueo = resolverArqueo(calculadoPorMedio(datos), c.declaracion)
    } catch (e) {
      throw new ErrorNegocio(e instanceof Error ? e.message : 'Arqueo inválido')
    }
    const errorDejado = validarEfectivoDejado(c.efectivoDejado, c.declaracion.efectivo)
    if (errorDejado) throw new ErrorNegocio(errorDejado)
    const retiroCierre = montoRetiroCierre(c.declaracion.efectivo, c.efectivoDejado)
    const ts = iso(now)

    const filasArqueo = arqueo.lineas.map(
      (l) =>
        ({
          id: newId(),
          turnoId: turno.id,
          medio: l.medio,
          calculado: l.calculado,
          declarado: l.declarado,
          contado: l.contado,
          createdAt: ts,
        }) satisfies typeof arqueosCaja.$inferInsert,
    )
    const retiro = retiroCierre
      ? ({
          id: newId(),
          sedeId: actor.sedeId,
          cajaId: actor.cajaId,
          turnoId: turno.id,
          tipo: 'retiro_cierre',
          monto: retiroCierre,
          motivo: MOTIVO_RETIRO_CIERRE,
          perfilId: actor.perfilId,
          autorizadoPor: autorizadoCierrePor,
          createdAt: ts,
        } satisfies typeof movimientosCaja.$inferInsert)
      : null

    const actual = await db.select().from(turnos).where(eq(turnos.id, turno.id)).get()
    if (!actual) throw new ErrorNegocio('El turno no existe')
    const cerrado = {
      ...actual,
      estado: 'cerrado' as const,
      cerradoEn: ts,
      perfilCierreId: actor.perfilId,
      cierreForzado: forzado,
      autorizadoCierrePor,
      diferencia: arqueo.diferencia,
      efectivoDejado: c.efectivoDejado,
      updatedAt: ts,
      version: actual.version + 1,
    } satisfies typeof turnos.$inferInsert

    await db.batch([
      db
        .update(turnos)
        .set({
          estado: cerrado.estado,
          cerradoEn: cerrado.cerradoEn,
          perfilCierreId: cerrado.perfilCierreId,
          cierreForzado: cerrado.cierreForzado,
          autorizadoCierrePor: cerrado.autorizadoCierrePor,
          diferencia: cerrado.diferencia,
          efectivoDejado: cerrado.efectivoDejado,
          updatedAt: cerrado.updatedAt,
          version: cerrado.version,
        })
        .where(and(eq(turnos.id, turno.id), eq(turnos.estado, 'abierto'))),
      insertOutbox(db, 'turnos', turno.id, turnos, cerrado, now),
      ...filasArqueo.flatMap((a) => [
        db.insert(arqueosCaja).values(a),
        insertOutbox(db, 'arqueos_caja', a.id, arqueosCaja, a, now),
      ]),
      ...(retiro
        ? [
            db.insert(movimientosCaja).values(retiro),
            insertOutbox(db, 'movimientos_caja', retiro.id, movimientosCaja, retiro, now),
          ]
        : []),
      ...(forzado
        ? insertEvento(
            db,
            actor,
            'turno_cierre_forzado',
            {
              turno_numero: turno.numero,
              duenio_turno_id: turno.perfilId,
              duenio_turno: turno.abiertoPor,
              diferencia: arqueo.diferencia,
              efectivo_dejado: c.efectivoDejado,
            },
            now,
            autorizadoCierrePor,
            turno.id,
          )
        : []),
    ])
    return { turnoId: turno.id, arqueo, retiroCierre, forzado }
  })
}

// ---------------------------------------------------------------------------
// Summaries (Z and reports)
// ---------------------------------------------------------------------------

/** Audit counters per shift (cantidad + monto in cents). */
export interface ContadoresTurno {
  itemsQuitados: { cantidad: number; monto: number }
  ventasCanceladas: { cantidad: number; monto: number }
  descuentos: { cantidad: number; monto: number }
  preciosModificados: { cantidad: number; monto: number }
  cajonManual: number
  retirosAutorizados: number
}

const CONTADORES_VACIOS: ContadoresTurno = {
  itemsQuitados: { cantidad: 0, monto: 0 },
  ventasCanceladas: { cantidad: 0, monto: 0 },
  descuentos: { cantidad: 0, monto: 0 },
  preciosModificados: { cantidad: 0, monto: 0 },
  cajonManual: 0,
  retirosAutorizados: 0,
}

/** Money impact of each audit event, from its `detalle`. */
const montoEvento = sql<number>`case ${eventosSeguridad.tipo}
  when 'item_quitado' then coalesce(json_extract(${eventosSeguridad.detalle}, '$.monto'), 0)
  when 'venta_cancelada' then coalesce(json_extract(${eventosSeguridad.detalle}, '$.total'), 0)
  when 'descuento_aplicado' then coalesce(json_extract(${eventosSeguridad.detalle}, '$.monto'), 0)
  when 'precio_modificado' then coalesce(
    (json_extract(${eventosSeguridad.detalle}, '$.precio_original') - json_extract(${eventosSeguridad.detalle}, '$.precio_unitario'))
      * json_extract(${eventosSeguridad.detalle}, '$.cantidad') / 1000, 0)
  else 0 end`

async function contadores(db: Db, turnoIds: string[]): Promise<Map<string, ContadoresTurno>> {
  const out = new Map<string, ContadoresTurno>()
  if (!turnoIds.length) return out
  const filas = await db
    .select({
      turnoId: eventosSeguridad.turnoId,
      tipo: eventosSeguridad.tipo,
      cantidad: sql<number>`count(*)`,
      monto: sql<number>`sum(${montoEvento})`,
    })
    .from(eventosSeguridad)
    .where(inArray(eventosSeguridad.turnoId, turnoIds))
    .groupBy(eventosSeguridad.turnoId, eventosSeguridad.tipo)
  for (const f of filas) {
    if (!f.turnoId) continue
    const c = out.get(f.turnoId) ?? structuredClone(CONTADORES_VACIOS)
    const par = { cantidad: f.cantidad, monto: Math.round(f.monto ?? 0) }
    const tipo = f.tipo as TipoEventoSeguridad
    if (tipo === 'item_quitado') c.itemsQuitados = par
    else if (tipo === 'venta_cancelada') c.ventasCanceladas = par
    else if (tipo === 'descuento_aplicado') c.descuentos = par
    else if (tipo === 'precio_modificado') c.preciosModificados = par
    else if (tipo === 'cajon_abierto_manual') c.cajonManual = f.cantidad
    else if (tipo === 'retiro_autorizado') c.retirosAutorizados = f.cantidad
    out.set(f.turnoId, c)
  }
  return out
}

export interface ResumenTurno {
  turno: {
    id: string
    numero: number
    sedeId: string
    cajaId: string
    cajaNombre: string
    cajaNumero: number
    perfilId: string
    duenio: string
    abiertoEn: string
    cerradoEn: string | null
    estado: 'abierto' | 'cerrado'
    montoSugerido: number | null
    montoInicial: number
    diferenciaApertura: number
    motivoDiferenciaApertura: string | null
    cerradoPor: string | null
    cierreForzado: boolean
    autorizadoCierrePor: string | null
    diferencia: number | null
    efectivoDejado: number | null
  }
  ventas: { cantidad: number; total: number; descuentos: number }
  cobrosPorMedio: Partial<Record<MedioPago, number>>
  /** Vale payments received in the shift, per medio. */
  cobrosVale: Partial<Record<MedioPago, number>>
  movimientos: MovimientoCajaFila[]
  /** Expected per medio (cash: before the closing withdrawal). */
  calculado: Record<MedioPago, number>
  /** Closing count (empty while open). */
  arqueo: { medio: MedioPago; calculado: number; declarado: number; contado: boolean }[]
  contadores: ContadoresTurno
}

const cierre = alias(perfiles, 'cierre')
const autorizaCierre = alias(perfiles, 'autoriza_cierre')

const columnasTurno = {
  id: turnos.id,
  numero: turnos.numero,
  sedeId: turnos.sedeId,
  cajaId: turnos.cajaId,
  cajaNombre: cajas.nombre,
  cajaNumero: cajas.numero,
  perfilId: turnos.perfilId,
  duenio: perfiles.nombre,
  abiertoEn: turnos.abiertoEn,
  cerradoEn: turnos.cerradoEn,
  estado: turnos.estado,
  montoSugerido: turnos.montoSugerido,
  montoInicial: turnos.montoInicial,
  diferenciaApertura: turnos.diferenciaApertura,
  motivoDiferenciaApertura: turnos.motivoDiferenciaApertura,
  cerradoPor: cierre.nombre,
  cierreForzado: turnos.cierreForzado,
  autorizadoCierrePor: autorizaCierre.nombre,
  diferencia: turnos.diferencia,
  efectivoDejado: turnos.efectivoDejado,
}

function selectTurnos(db: Db) {
  return db
    .select(columnasTurno)
    .from(turnos)
    .innerJoin(perfiles, eq(perfiles.id, turnos.perfilId))
    .innerJoin(cajas, eq(cajas.id, turnos.cajaId))
    .leftJoin(cierre, eq(cierre.id, turnos.perfilCierreId))
    .leftJoin(autorizaCierre, eq(autorizaCierre.id, turnos.autorizadoCierrePor))
}

export async function resumenTurno(db: Db, turnoId: string): Promise<ResumenTurno> {
  const turno = await selectTurnos(db).where(eq(turnos.id, turnoId)).get()
  if (!turno) throw new ErrorNegocio('El turno no existe')
  const datos = await datosCalculo(db, turnoId)
  const v = await db
    .select({
      cantidad: sql<number>`count(*)`,
      total: sql<number>`coalesce(sum(${ventas.total}), 0)`,
      descuentos: sql<number>`coalesce(sum(${ventas.descuento}), 0)`,
    })
    .from(ventas)
    .where(and(eq(ventas.turnoId, turnoId), eq(ventas.estado, 'completada')))
    .get()
  const arqueo = await db
    .select({
      medio: arqueosCaja.medio,
      calculado: arqueosCaja.calculado,
      declarado: arqueosCaja.declarado,
      contado: arqueosCaja.contado,
    })
    .from(arqueosCaja)
    .where(eq(arqueosCaja.turnoId, turnoId))
  const orden = (m: MedioPago) => MEDIOS_PAGO.indexOf(m)
  // Expected cash for the count excludes the closing withdrawal (it happens after it).
  const sinCierre = {
    ...datos,
    movimientos: datos.movimientos.filter((m) => m.tipo !== 'retiro_cierre'),
  }
  return {
    turno,
    ventas: v ?? { cantidad: 0, total: 0, descuentos: 0 },
    cobrosPorMedio: datos.cobrosPorMedio,
    cobrosVale: datos.cobrosVale ?? {},
    movimientos: datos.movimientosFilas,
    calculado: calculadoPorMedio(sinCierre),
    arqueo: arqueo.sort((a, b) => orden(a.medio) - orden(b.medio)),
    contadores:
      (await contadores(db, [turnoId])).get(turnoId) ?? structuredClone(CONTADORES_VACIOS),
  }
}

/** Last closed shift of the actor in this caja (a cajero's own Z). */
export async function ultimoTurnoPropio(db: Db, actor: Actor): Promise<string | null> {
  const t = await db
    .select({ id: turnos.id })
    .from(turnos)
    .where(and(eq(turnos.cajaId, actor.cajaId), eq(turnos.perfilId, actor.perfilId)))
    .orderBy(desc(turnos.numero))
    .get()
  return t?.id ?? null
}

// ---------------------------------------------------------------------------
// Reports (this PC's data; the consolidated view per sede comes with the web panel)
// ---------------------------------------------------------------------------

export interface FiltroTurnos {
  /** Local-time range as ISO instants: [desde, hasta). */
  desde: string
  hasta: string
  perfilId?: string | null
}

export interface FilaReporteTurno extends Omit<
  ResumenTurno,
  'movimientos' | 'calculado' | 'arqueo'
> {
  retiros: number
  ingresos: number
}

/** Shifts opened in the range in the actor's sede, newest first, with their counters. */
export async function listarTurnos(
  db: Db,
  actor: Actor,
  f: FiltroTurnos,
): Promise<FilaReporteTurno[]> {
  await exigirPermiso(db, actor, 'reportes.ver')
  const filas = await selectTurnos(db)
    .where(
      and(
        eq(turnos.sedeId, actor.sedeId),
        gte(turnos.abiertoEn, f.desde),
        lt(turnos.abiertoEn, f.hasta),
        f.perfilId ? eq(turnos.perfilId, f.perfilId) : undefined,
      ),
    )
    .all()
  filas.sort((a, b) => b.abiertoEn.localeCompare(a.abiertoEn))
  const ids = filas.map((t) => t.id)
  if (!ids.length) return []
  const [vs, pagos, pagosVale, movs, cont] = await Promise.all([
    db
      .select({
        turnoId: ventas.turnoId,
        cantidad: sql<number>`count(*)`,
        total: sql<number>`sum(${ventas.total})`,
        descuentos: sql<number>`sum(${ventas.descuento})`,
      })
      .from(ventas)
      .where(and(inArray(ventas.turnoId, ids), eq(ventas.estado, 'completada')))
      .groupBy(ventas.turnoId),
    db
      .select({
        turnoId: ventas.turnoId,
        medio: ventaPagos.medio,
        monto: sql<number>`sum(${ventaPagos.monto})`,
      })
      .from(ventaPagos)
      .innerJoin(ventas, eq(ventas.id, ventaPagos.ventaId))
      .where(and(inArray(ventas.turnoId, ids), eq(ventas.estado, 'completada')))
      .groupBy(ventas.turnoId, ventaPagos.medio),
    db
      .select({
        turnoId: cobrosVale.turnoId,
        medio: cobrosVale.medio,
        monto: sql<number>`sum(${cobrosVale.monto})`,
      })
      .from(cobrosVale)
      .where(inArray(cobrosVale.turnoId, ids))
      .groupBy(cobrosVale.turnoId, cobrosVale.medio),
    db
      .select({
        turnoId: movimientosCaja.turnoId,
        tipo: movimientosCaja.tipo,
        monto: sql<number>`sum(${movimientosCaja.monto})`,
      })
      .from(movimientosCaja)
      .where(inArray(movimientosCaja.turnoId, ids))
      .groupBy(movimientosCaja.turnoId, movimientosCaja.tipo),
    contadores(db, ids),
  ])
  return filas.map((turno) => {
    const v = vs.find((x) => x.turnoId === turno.id)
    const m = (tipo: TipoMovimientoCaja) =>
      movs.find((x) => x.turnoId === turno.id && x.tipo === tipo)?.monto ?? 0
    return {
      turno,
      ventas: { cantidad: v?.cantidad ?? 0, total: v?.total ?? 0, descuentos: v?.descuentos ?? 0 },
      cobrosPorMedio: Object.fromEntries(
        pagos.filter((p) => p.turnoId === turno.id).map((p) => [p.medio, p.monto]),
      ),
      cobrosVale: Object.fromEntries(
        pagosVale.filter((p) => p.turnoId === turno.id).map((p) => [p.medio, p.monto]),
      ),
      retiros: m('retiro') + m('retiro_cierre'),
      ingresos: m('ingreso'),
      contadores: cont.get(turno.id) ?? structuredClone(CONTADORES_VACIOS),
    }
  })
}

export interface EventoTurno {
  id: string
  tipo: TipoEventoSeguridad
  ocurridoEn: string
  perfil: string | null
  autorizadoPor: string | null
  detalle: Record<string, unknown>
}

/** Audit trail of one shift (report drill-down). */
export async function eventosDeTurno(
  db: Db,
  actor: Actor,
  turnoId: string,
): Promise<EventoTurno[]> {
  await exigirPermiso(db, actor, 'reportes.ver')
  const autorizador = alias(perfiles, 'autorizador')
  const filas = await db
    .select({
      id: eventosSeguridad.id,
      tipo: eventosSeguridad.tipo,
      ocurridoEn: eventosSeguridad.ocurridoEn,
      perfil: perfiles.nombre,
      autorizadoPor: autorizador.nombre,
      detalle: eventosSeguridad.detalle,
    })
    .from(eventosSeguridad)
    .leftJoin(perfiles, eq(perfiles.id, eventosSeguridad.perfilId))
    .leftJoin(autorizador, eq(autorizador.id, eventosSeguridad.autorizadoPor))
    .where(and(eq(eventosSeguridad.turnoId, turnoId), eq(eventosSeguridad.sedeId, actor.sedeId)))
    .orderBy(asc(eventosSeguridad.ocurridoEn))
  return filas.map((f) => ({ ...f, detalle: (f.detalle ?? {}) as Record<string, unknown> }))
}

/** Users with shifts in this sede (report filter). */
export async function empleadosConTurnos(db: Db, actor: Actor) {
  return db
    .selectDistinct({ id: perfiles.id, nombre: perfiles.nombre })
    .from(turnos)
    .innerJoin(perfiles, eq(perfiles.id, turnos.perfilId))
    .where(eq(turnos.sedeId, actor.sedeId))
    .orderBy(asc(perfiles.nombre))
}

/** Daily Z of a caja: every shift opened on the local day `[desde, hasta)`. */
export async function zDiario(db: Db, actor: Actor, desde: string, hasta: string) {
  await exigirPermiso(db, actor, 'reportes.ver')
  const ids = await db
    .select({ id: turnos.id })
    .from(turnos)
    .where(
      and(
        eq(turnos.cajaId, actor.cajaId),
        gte(turnos.abiertoEn, desde),
        lt(turnos.abiertoEn, hasta),
      ),
    )
    .orderBy(asc(turnos.numero))
  return Promise.all(ids.map((t) => resumenTurno(db, t.id)))
}

/** Header data for shift reports (comercio, sede and caja of this PC). */
export async function cabeceraImpresion(db: Db, cajaId: string) {
  const caja = await db
    .select({
      nombre: cajas.nombre,
      numero: cajas.numero,
      sedeId: sedes.id,
      sedeNombre: sedes.nombre,
      sedeCodigo: sedes.codigo,
    })
    .from(cajas)
    .innerJoin(sedes, eq(sedes.id, cajas.sedeId))
    .where(eq(cajas.id, cajaId))
    .get()
  if (!caja) throw new ErrorNegocio('La caja no existe')
  const { nombre, emisor } = await emisorDeLaSede(db, caja.sedeId)
  return {
    comercio: nombre,
    emisor: { razonSocial: emisor.razonSocial, cuit: emisor.cuit },
    sede: { nombre: caja.sedeNombre, codigo: caja.sedeCodigo },
    caja: { nombre: caja.nombre, numero: caja.numero },
  }
}
