import {
  cajaSchema,
  emisorDeSede,
  ESTADO_PIN_INICIAL,
  newId,
  sedeSchema,
  type CajaInput,
  type CondicionIva,
  type DatosFiscales,
  type SedeInput,
} from '@kiosco/shared'
import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm'
import type { Db } from '../proxy'
import { cajas, carritoActual, comercio, pinEstado, sedes, turnos, vinculacion } from '../schema'
import {
  enSerie,
  ErrorNegocio,
  exigirPermiso,
  insertEvento,
  insertOutbox,
  iso,
  metaAlta,
  type Actor,
} from './comun'

export interface SedeConCajas {
  id: string
  nombre: string
  codigo: string
  domicilio: string | null
  activa: boolean
  razonSocial: string | null
  cuit: string | null
  condicionIva: CondicionIva | null
  inicioActividades: string | null
  puntoVenta: number | null
  cajas: { id: string; nombre: string; numero: number }[]
}

export async function listarSedes(db: Db): Promise<SedeConCajas[]> {
  const [filas, todasLasCajas] = await Promise.all([
    db
      .select()
      .from(sedes)
      .where(isNull(sedes.deletedAt))
      .orderBy(asc(sql`lower(${sedes.nombre})`)),
    db
      .select({ id: cajas.id, sedeId: cajas.sedeId, nombre: cajas.nombre, numero: cajas.numero })
      .from(cajas)
      .where(isNull(cajas.deletedAt))
      .orderBy(asc(cajas.numero)),
  ])
  return filas.map((s) => ({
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
    cajas: todasLasCajas
      .filter((c) => c.sedeId === s.id)
      .map(({ id, nombre, numero }) => ({ id, nombre, numero })),
  }))
}

/**
 * What tickets and reports of a sede print as issuer: the comercio's name (always, as the
 * trade name) and the fiscal data of the sede, or of the comercio when the sede has none.
 */
export async function emisorDeLaSede(
  db: Db,
  sedeId: string,
): Promise<{ nombre: string; emisor: DatosFiscales }> {
  const [c, s] = await Promise.all([
    db.select().from(comercio).where(isNull(comercio.deletedAt)).get(),
    db.select().from(sedes).where(eq(sedes.id, sedeId)).get(),
  ])
  const delComercio: DatosFiscales = {
    razonSocial: c?.razonSocial ?? null,
    cuit: c?.cuit ?? null,
    condicionIva: c?.condicionIva ?? null,
    ingresosBrutos: c?.ingresosBrutos ?? null,
    domicilio: c?.domicilio ?? null,
    inicioActividades: c?.inicioActividades ?? null,
  }
  const deLaSede: DatosFiscales = {
    razonSocial: s?.razonSocial ?? null,
    cuit: s?.cuit ?? null,
    condicionIva: s?.condicionIva ?? null,
    ingresosBrutos: s?.ingresosBrutos ?? null,
    domicilio: s?.domicilio ?? null,
    inicioActividades: s?.inicioActividades ?? null,
  }
  return { nombre: c?.razonSocial ?? '', emisor: emisorDeSede(deLaSede, delComercio) }
}

async function sedeLibre(db: Db, datos: { nombre: string; codigo: string }, exceptoId?: string) {
  const otra = await db
    .select({ nombre: sedes.nombre, codigo: sedes.codigo })
    .from(sedes)
    .where(
      and(
        isNull(sedes.deletedAt),
        exceptoId ? ne(sedes.id, exceptoId) : undefined,
        sql`(lower(${sedes.nombre}) = lower(${datos.nombre}) or ${sedes.codigo} = ${datos.codigo})`,
      ),
    )
    .get()
  if (!otra) return
  throw new ErrorNegocio(
    otra.codigo === datos.codigo
      ? `El código ${datos.codigo} ya lo usa la sede ${otra.nombre}`
      : `Ya existe una sede llamada "${datos.nombre}"`,
  )
}

export function crearSede(db: Db, actor: Actor, input: SedeInput, now = new Date()) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'sedes.gestionar')
    const datos = sedeSchema.parse(input)
    await sedeLibre(db, datos)
    const fila = { id: newId(), ...datos, activa: true, ...metaAlta(now) }
    await db.batch([
      db.insert(sedes).values(fila),
      insertOutbox(db, 'sedes', fila.id, sedes, fila, now),
    ])
    return fila.id
  })
}

async function obtenerSede(db: Db, id: string) {
  const s = await db
    .select()
    .from(sedes)
    .where(and(eq(sedes.id, id), isNull(sedes.deletedAt)))
    .get()
  if (!s) throw new ErrorNegocio('La sede no existe')
  return s
}

export function actualizarSede(
  db: Db,
  actor: Actor,
  id: string,
  input: SedeInput & { activa?: boolean },
  now = new Date(),
) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'sedes.gestionar')
    const datos = sedeSchema.parse(input)
    const anterior = await obtenerSede(db, id)
    await sedeLibre(db, datos, id)
    const activa = input.activa ?? anterior.activa
    if (!activa && actor.sedeId === id) {
      throw new ErrorNegocio('No podés desactivar la sede de esta caja')
    }
    const fila = {
      ...anterior,
      ...datos,
      activa,
      updatedAt: iso(now),
      version: anterior.version + 1,
    }
    await db.batch([
      db.update(sedes).set(fila).where(eq(sedes.id, id)),
      insertOutbox(db, 'sedes', id, sedes, fila, now),
    ])
  })
}

async function cajaLibre(
  db: Db,
  sedeId: string,
  datos: { nombre: string; numero: number },
  exceptoId?: string,
) {
  const otra = await db
    .select({ nombre: cajas.nombre, numero: cajas.numero })
    .from(cajas)
    .where(
      and(
        eq(cajas.sedeId, sedeId),
        isNull(cajas.deletedAt),
        exceptoId ? ne(cajas.id, exceptoId) : undefined,
        sql`(lower(${cajas.nombre}) = lower(${datos.nombre}) or ${cajas.numero} = ${datos.numero})`,
      ),
    )
    .get()
  if (!otra) return
  throw new ErrorNegocio(
    otra.numero === datos.numero
      ? `La caja número ${datos.numero} ya existe en esta sede (${otra.nombre})`
      : `Ya existe una caja llamada "${datos.nombre}" en esta sede`,
  )
}

export function crearCaja(
  db: Db,
  actor: Actor,
  sedeId: string,
  input: CajaInput,
  now = new Date(),
) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'sedes.gestionar')
    await obtenerSede(db, sedeId)
    const datos = cajaSchema.parse(input)
    await cajaLibre(db, sedeId, datos)
    const fila = {
      id: newId(),
      sedeId,
      ...datos,
      versionApp: null,
      ultimoSync: null,
      ...metaAlta(now),
    } satisfies typeof cajas.$inferInsert
    await db.batch([
      db.insert(cajas).values(fila),
      insertOutbox(db, 'cajas', fila.id, cajas, fila, now),
    ])
    return fila.id
  })
}

export function actualizarCaja(
  db: Db,
  actor: Actor,
  id: string,
  input: CajaInput,
  now = new Date(),
) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'sedes.gestionar')
    const anterior = await db
      .select()
      .from(cajas)
      .where(and(eq(cajas.id, id), isNull(cajas.deletedAt)))
      .get()
    if (!anterior) throw new ErrorNegocio('La caja no existe')
    const datos = cajaSchema.parse(input)
    await cajaLibre(db, anterior.sedeId, datos, id)
    const fila = { ...anterior, ...datos, updatedAt: iso(now), version: anterior.version + 1 }
    await db.batch([
      db.update(cajas).set(fila).where(eq(cajas.id, id)),
      insertOutbox(db, 'cajas', id, cajas, fila, now),
    ])
  })
}

/**
 * Revincular (admin): this PC becomes another caja. Same rules it will have online
 * (Fase 2 adds "outbox fully synced" and the server-side link): no open cash session on
 * the current caja and no cart in progress. Audited as `caja_vinculada`.
 */
export function vincularEstaPC(db: Db, actor: Actor, cajaId: string, now = new Date()) {
  return enSerie(db, async () => {
    await exigirPermiso(db, actor, 'caja.vincular')
    if (cajaId === actor.cajaId) throw new ErrorNegocio('Esta PC ya es esa caja')
    const destino = await db
      .select({ id: cajas.id, sedeId: cajas.sedeId, activa: sedes.activa })
      .from(cajas)
      .innerJoin(sedes, eq(sedes.id, cajas.sedeId))
      .where(and(eq(cajas.id, cajaId), isNull(cajas.deletedAt), isNull(sedes.deletedAt)))
      .get()
    if (!destino) throw new ErrorNegocio('La caja no existe')
    if (!destino.activa) throw new ErrorNegocio('La sede de esa caja está desactivada')
    const turno = await db
      .select({ id: turnos.id })
      .from(turnos)
      .where(and(eq(turnos.cajaId, actor.cajaId), eq(turnos.estado, 'abierto')))
      .get()
    if (turno) throw new ErrorNegocio('Cerrá el turno abierto antes de revincular la PC')
    const carrito = await db
      .select({ c: carritoActual.cajaId })
      .from(carritoActual)
      .where(eq(carritoActual.cajaId, actor.cajaId))
      .get()
    if (carrito) throw new ErrorNegocio('Hay una venta en curso: cobrala o cancelala antes')

    await db.batch([
      db
        .update(vinculacion)
        .set({ cajaId, sedeId: destino.sedeId, vinculadaEn: iso(now), perfilId: actor.perfilId })
        .where(eq(vinculacion.id, 1)),
      db
        .insert(pinEstado)
        .values({ cajaId, ...ESTADO_PIN_INICIAL })
        .onConflictDoNothing(),
      ...insertEvento(
        db,
        actor,
        'caja_vinculada',
        {
          caja_anterior: actor.cajaId,
          sede_anterior: actor.sedeId,
          caja_nueva: cajaId,
          sede_nueva: destino.sedeId,
        },
        now,
      ),
    ])
  })
}
