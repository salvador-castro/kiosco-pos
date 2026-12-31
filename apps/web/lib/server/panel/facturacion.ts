/**
 * Panel → Facturación: certificates, which sedes invoice and from when, the environment,
 * and the vouchers that need attention. Everything scoped by the session's comercio.
 */
import { and, count, desc, eq, inArray, isNull } from 'drizzle-orm'
import { ApiError } from '../auth'
import { listarCertificados } from '../arca/facturacion'
import type { AmbienteArca } from '../arca/soap'
import {
  arcaCertificados,
  cajas,
  comercios,
  comprobantes,
  eventosPanel,
  sedes,
  ventas,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import type { Actor } from './sedes'

/** What a sede lacks to invoice (its own fiscal data, or the comercio's). */
function faltantes(
  s: typeof sedes.$inferSelect,
  c: typeof comercios.$inferSelect,
  certificados: { cuit: string; ambiente: AmbienteArca }[],
): string[] {
  const cuit = s.cuit ?? c.cuit
  const condicion = s.cuit ? s.condicionIva : (s.condicionIva ?? c.condicionIva)
  const inicio = s.cuit ? s.inicioActividades : (s.inicioActividades ?? c.inicioActividades)
  const out: string[] = []
  if (!cuit) out.push('CUIT')
  if (!condicion) out.push('condición frente al IVA')
  if (!inicio) out.push('inicio de actividades')
  if (!s.puntoVenta) out.push('punto de venta')
  if (cuit && !certificados.some((x) => x.cuit === cuit && x.ambiente === c.ambiente)) {
    out.push(`certificado de ${c.ambiente === 'produccion' ? 'producción' : 'homologación'}`)
  }
  return out
}

export async function estadoFacturacion(db: DbLike, comercioId: string) {
  const [c] = await db.select().from(comercios).where(eq(comercios.id, comercioId))
  if (!c) throw new ApiError(404, 'comercio_inexistente', 'El comercio no existe')
  const certificados = await listarCertificados(db, comercioId)
  const filas = await db
    .select()
    .from(sedes)
    .where(and(eq(sedes.comercioId, comercioId), isNull(sedes.deletedAt)))
    .orderBy(sedes.nombre)
  const porEstado = await db
    .select({ estado: comprobantes.estado, n: count() })
    .from(comprobantes)
    .where(and(eq(comprobantes.comercioId, comercioId), eq(comprobantes.ambiente, c.ambiente)))
    .groupBy(comprobantes.estado)
  const problemas = await db
    .select({
      id: comprobantes.id,
      tipo: comprobantes.tipo,
      estado: comprobantes.estado,
      total: comprobantes.total,
      observaciones: comprobantes.observaciones,
      intentos: comprobantes.intentos,
      creado: comprobantes.createdAt,
      sede: sedes.nombre,
      caja: cajas.nombre,
      venta: ventas.numero,
    })
    .from(comprobantes)
    .innerJoin(sedes, and(eq(sedes.comercioId, comercioId), eq(sedes.id, comprobantes.sedeId)))
    .innerJoin(cajas, and(eq(cajas.comercioId, comercioId), eq(cajas.id, comprobantes.cajaId)))
    .innerJoin(ventas, and(eq(ventas.comercioId, comercioId), eq(ventas.id, comprobantes.ventaId)))
    .where(
      and(
        eq(comprobantes.comercioId, comercioId),
        eq(comprobantes.ambiente, c.ambiente),
        inArray(comprobantes.estado, ['rechazado', 'en_proceso', 'pendiente']),
      ),
    )
    .orderBy(desc(comprobantes.createdAt))
    .limit(100)
  const conteo = Object.fromEntries(porEstado.map((p) => [p.estado, p.n]))
  return {
    ambiente: c.ambiente,
    certificados,
    sedes: filas.map((s) => ({
      id: s.id,
      nombre: s.nombre,
      cuit: s.cuit ?? c.cuit,
      razonSocial: s.razonSocial ?? c.razonSocial,
      condicionIva: s.condicionIva ?? c.condicionIva,
      ingresosBrutos: s.ingresosBrutos ?? c.ingresosBrutos,
      inicioActividades: s.inicioActividades ?? c.inicioActividades,
      puntoVenta: s.puntoVenta,
      facturacionDesde: s.facturacionDesde?.toISOString() ?? null,
      faltan: faltantes(s, c, certificados),
    })),
    conteo: {
      autorizados: conteo.autorizado ?? 0,
      pendientes: (conteo.pendiente ?? 0) + (conteo.en_proceso ?? 0),
      rechazados: conteo.rechazado ?? 0,
    },
    problemas: problemas.map((p) => ({ ...p, creado: p.creado.toISOString() })),
  }
}

/**
 * Turns invoicing on (from `desde`, default now) or off for a sede. Turning it on needs the
 * fiscal data and the certificate of the comercio's current environment.
 */
export async function cambiarFacturacionSede(
  db: DbLike,
  actor: Actor,
  sedeId: string,
  activa: boolean,
  desde = new Date(),
) {
  const [s] = await db
    .select()
    .from(sedes)
    .where(and(eq(sedes.id, sedeId), eq(sedes.comercioId, actor.comercioId)))
  const [c] = await db.select().from(comercios).where(eq(comercios.id, actor.comercioId))
  if (!s || !c) throw new ApiError(404, 'sede_inexistente', 'La sede no existe')
  if (activa) {
    const certificados = await db
      .select({ cuit: arcaCertificados.cuit, ambiente: arcaCertificados.ambiente })
      .from(arcaCertificados)
      .where(eq(arcaCertificados.comercioId, actor.comercioId))
    const f = faltantes(s, c, certificados)
    if (f.length) {
      throw new ApiError(409, 'faltan_datos_fiscales', `Para facturar falta: ${f.join(', ')}`)
    }
  }
  await db.transaction(async (tx) => {
    await tx
      .update(sedes)
      .set({ facturacionDesde: activa ? desde : null })
      .where(and(eq(sedes.id, sedeId), eq(sedes.comercioId, actor.comercioId)))
    await tx.insert(eventosPanel).values({
      tipo: 'arca_facturacion_cambiada',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { sedeId, activa, desde: activa ? desde.toISOString() : null },
    })
  })
}

/** Homologación ↔ producción, only with nothing pending (a voucher keeps its environment). */
export async function cambiarAmbiente(db: DbLike, actor: Actor, ambiente: AmbienteArca) {
  const [p] = await db
    .select({ n: count() })
    .from(comprobantes)
    .where(
      and(
        eq(comprobantes.comercioId, actor.comercioId),
        inArray(comprobantes.estado, ['pendiente', 'en_proceso']),
      ),
    )
  if ((p?.n ?? 0) > 0) {
    throw new ApiError(
      409,
      'comprobantes_pendientes',
      'Hay comprobantes pendientes: esperá a que salgan antes de cambiar el ambiente',
    )
  }
  await db.transaction(async (tx) => {
    await tx.update(comercios).set({ ambiente }).where(eq(comercios.id, actor.comercioId))
    await tx.insert(eventosPanel).values({
      tipo: 'arca_facturacion_cambiada',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { ambiente },
    })
  })
}

/** A rejected voucher goes back to the queue (after fixing what ARCA complained about). */
export async function reintentarComprobante(db: DbLike, actor: Actor, id: string) {
  const [v] = await db
    .select({ estado: ventas.estado, asociadoId: comprobantes.asociadoId })
    .from(comprobantes)
    .innerJoin(
      ventas,
      and(eq(ventas.comercioId, actor.comercioId), eq(ventas.id, comprobantes.ventaId)),
    )
    .where(and(eq(comprobantes.id, id), eq(comprobantes.comercioId, actor.comercioId)))
  // An invoice of a cancelled sale isn't retried (it would need a credit note right after).
  if (v && !v.asociadoId && v.estado === 'anulada') {
    throw new ApiError(409, 'venta_anulada', 'La venta está anulada: no se factura')
  }
  const r = await db
    .update(comprobantes)
    .set({ estado: 'pendiente', intentos: 0, proximoIntento: null, numero: null, fecha: null })
    .where(
      and(
        eq(comprobantes.id, id),
        eq(comprobantes.comercioId, actor.comercioId),
        eq(comprobantes.estado, 'rechazado'),
      ),
    )
    .returning({ id: comprobantes.id })
  if (!r.length)
    throw new ApiError(409, 'no_rechazado', 'Solo se reintenta un comprobante rechazado')
}
