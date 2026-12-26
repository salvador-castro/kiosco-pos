/**
 * Electronic invoicing of the sales (Fase 3). Every completed sale of a sede that invoices
 * (`sedes.facturacion_desde`) gets a `comprobantes` row; a cancelled sale whose invoice was
 * authorized gets a credit note. They're requested in chronological order, one sequence at
 * a time:
 *
 *  1. lease the sequence (CUIT, environment, point of sale, type);
 *  2. number = last authorized + 1, saved as `en_proceso` BEFORE calling ARCA;
 *  3. FECAESolicitar → `autorizado` (CAE) or `rechazado` (observations).
 *
 * If step 3 fails without an answer (timeout, network, SOAP fault) the voucher stays
 * `en_proceso` and the next attempt first asks ARCA (FECompConsultar) whether that number
 * was authorized: never a skipped or duplicated number.
 */
import {
  desgloseIva,
  tipoFactura,
  tipoNotaCredito,
  type AlicuotaDesglose,
  type CondicionIva,
  type TipoComprobante,
} from '@kiosco/shared'
import { and, asc, eq, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm'
import forge from 'node-forge'
import { ApiError } from '../auth'
import { cifrar, descifrar } from '../cifrado'
import {
  arcaCertificados,
  arcaSecuencias,
  arcaTokens,
  comercios,
  comprobantes,
  eventosPanel,
  sedes,
  ventaItems,
  ventaPagos,
  ventas,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import type { Actor } from '../panel/sedes'
import { consultaPadron, SERVICIO_PADRON, type DatosPadron } from './padron'
import { ArcaError, type AmbienteArca } from './soap'
import { loginCms, type TicketAcceso } from './wsaa'
import {
  consultarComprobante,
  puntosVentaWs,
  solicitarCae,
  ultimoComprobante,
  type AuthWsfe,
  type ComprobanteEmitido,
  type PuntoVentaWs,
  type RespuestaCae,
  type SolicitudCae,
} from './wsfe'

/** ARCA calls, injectable (tests never touch the network). */
export interface ClienteArca {
  login(
    ambiente: AmbienteArca,
    certPem: string,
    keyPem: string,
    servicio?: string,
  ): Promise<TicketAcceso>
  ultimo(a: AmbienteArca, c: AuthWsfe, pv: number, tipo: TipoComprobante): Promise<number>
  solicitar(a: AmbienteArca, c: AuthWsfe, s: SolicitudCae): Promise<RespuestaCae>
  consultar(
    a: AmbienteArca,
    c: AuthWsfe,
    pv: number,
    tipo: TipoComprobante,
    numero: number,
  ): Promise<ComprobanteEmitido>
  puntos(a: AmbienteArca, c: AuthWsfe): Promise<PuntoVentaWs[]>
  padron(a: AmbienteArca, c: AuthWsfe): Promise<DatosPadron>
}

export const clienteArca: ClienteArca = {
  login: (ambiente, certPem, keyPem, servicio) => loginCms({ ambiente, certPem, keyPem, servicio }),
  ultimo: ultimoComprobante,
  solicitar: solicitarCae,
  consultar: consultarComprobante,
  puntos: puntosVentaWs,
  padron: consultaPadron,
}

type Comprobante = typeof comprobantes.$inferSelect

const contextoClave = (comercioId: string, cuit: string, ambiente: AmbienteArca) =>
  `arca:${comercioId}:${cuit}:${ambiente}`

// ---------------------------------------------------------------------------
// Certificados
// ---------------------------------------------------------------------------

/** "CUIT 33714415749" in the certificate subject's serialNumber. */
export function cuitDeCertificado(cert: forge.pki.Certificate): string | null {
  const sn = cert.subject.getField({ name: 'serialNumber' }) as { value?: string } | null
  const m = /(\d{11})/.exec(sn?.value ?? '')
  return m?.[1] ?? null
}

export interface DatosCertificado {
  certPem: string
  keyPem: string
  ambiente: AmbienteArca
}

/** Checks the pair (key matches, not expired, has a CUIT) and stores it, key encrypted. */
export async function guardarCertificado(
  db: DbLike,
  actor: Actor,
  d: DatosCertificado,
  clave: Buffer,
  ahora = new Date(),
) {
  let cert: forge.pki.Certificate
  let key: forge.pki.rsa.PrivateKey
  try {
    cert = forge.pki.certificateFromPem(d.certPem)
  } catch {
    throw new ApiError(400, 'certificado_invalido', 'El certificado (.crt) no es válido')
  }
  try {
    key = forge.pki.privateKeyFromPem(d.keyPem) as forge.pki.rsa.PrivateKey
  } catch {
    throw new ApiError(400, 'clave_invalida', 'La clave privada (.key) no es válida')
  }
  const publica = cert.publicKey as forge.pki.rsa.PublicKey
  if (key.n.compareTo(publica.n) !== 0) {
    throw new ApiError(400, 'clave_no_coincide', 'La clave privada no corresponde al certificado')
  }
  if (cert.validity.notAfter <= ahora) {
    throw new ApiError(400, 'certificado_vencido', 'El certificado está vencido')
  }
  const cuit = cuitDeCertificado(cert)
  if (!cuit) throw new ApiError(400, 'certificado_sin_cuit', 'El certificado no tiene un CUIT')
  const sujeto = cert.subject.attributes
    .map((a) => `${a.shortName ?? a.name}=${a.value}`)
    .join(', ')
  const fila = {
    comercioId: actor.comercioId,
    cuit,
    ambiente: d.ambiente,
    certPem: forge.pki.certificateToPem(cert),
    keyCifrada: cifrar(
      forge.pki.privateKeyToPem(key),
      clave,
      contextoClave(actor.comercioId, cuit, d.ambiente),
    ),
    sujeto,
    validoDesde: cert.validity.notBefore,
    validoHasta: cert.validity.notAfter,
    perfilId: actor.perfilId,
    updatedAt: ahora,
  }
  await db.transaction(async (tx) => {
    await tx
      .insert(arcaCertificados)
      .values(fila)
      .onConflictDoUpdate({
        target: [arcaCertificados.comercioId, arcaCertificados.cuit, arcaCertificados.ambiente],
        set: fila,
      })
    await tx.insert(eventosPanel).values({
      tipo: 'arca_certificado_cargado',
      comercioId: actor.comercioId,
      perfilId: actor.perfilId,
      detalle: { cuit, ambiente: d.ambiente, validoHasta: fila.validoHasta.toISOString() },
    })
  })
  return { cuit, ambiente: d.ambiente, sujeto, validoHasta: fila.validoHasta.toISOString() }
}

export async function listarCertificados(db: DbLike, comercioId: string) {
  const filas = await db
    .select({
      cuit: arcaCertificados.cuit,
      ambiente: arcaCertificados.ambiente,
      sujeto: arcaCertificados.sujeto,
      validoHasta: arcaCertificados.validoHasta,
      cargado: arcaCertificados.updatedAt,
    })
    .from(arcaCertificados)
    .where(eq(arcaCertificados.comercioId, comercioId))
    .orderBy(asc(arcaCertificados.cuit))
  return filas.map((f) => ({
    ...f,
    validoHasta: f.validoHasta.toISOString(),
    cargado: f.cargado.toISOString(),
  }))
}

/**
 * Delete a stored certificate (CUIT + environment) of the comercio. A sede that invoices
 * with that CUIT will stop being able to until another one is loaded; the UI warns first.
 */
export async function eliminarCertificado(
  db: DbLike,
  comercioId: string,
  cuit: string,
  ambiente: AmbienteArca,
): Promise<void> {
  const borradas = await db
    .delete(arcaCertificados)
    .where(
      and(
        eq(arcaCertificados.comercioId, comercioId),
        eq(arcaCertificados.cuit, cuit),
        eq(arcaCertificados.ambiente, ambiente),
      ),
    )
    .returning({ cuit: arcaCertificados.cuit })
  if (borradas.length === 0) {
    throw new ApiError(404, 'certificado_inexistente', 'Ese certificado no existe')
  }
}

// ---------------------------------------------------------------------------
// Ticket de acceso (WSAA)
// ---------------------------------------------------------------------------

/** WSAA says this when a TA for the same certificate is still valid (e.g. the old system). */
const YA_TIENE_TA = /alreadyAuthenticated|ya posee un TA valido/i

/** The cached TA if it lasts 5 more minutes, else a new one (stored encrypted). */
export async function credencialesArca(
  db: DbLike,
  cliente: ClienteArca,
  clave: Buffer,
  q: { comercioId: string; cuit: string; ambiente: AmbienteArca },
  ahora = new Date(),
  servicio = 'wsfe',
): Promise<AuthWsfe> {
  const ctx = contextoClave(q.comercioId, q.cuit, q.ambiente)
  const clavePk = and(
    eq(arcaTokens.comercioId, q.comercioId),
    eq(arcaTokens.cuit, q.cuit),
    eq(arcaTokens.ambiente, q.ambiente),
    eq(arcaTokens.servicio, servicio),
  )
  const [ta] = await db.select().from(arcaTokens).where(clavePk)
  if (ta && ta.expira.getTime() > ahora.getTime() + 5 * 60_000) {
    return {
      cuit: q.cuit,
      ticket: {
        token: descifrar(ta.tokenCifrado, clave, ctx),
        sign: descifrar(ta.signCifrado, clave, ctx),
        expiracion: ta.expira.toISOString(),
      },
    }
  }
  const [cert] = await db
    .select()
    .from(arcaCertificados)
    .where(
      and(
        eq(arcaCertificados.comercioId, q.comercioId),
        eq(arcaCertificados.cuit, q.cuit),
        eq(arcaCertificados.ambiente, q.ambiente),
      ),
    )
  if (!cert) {
    throw new ArcaError(`No hay un certificado de ARCA cargado para el CUIT ${q.cuit}`)
  }
  let nuevo: TicketAcceso
  try {
    nuevo = await cliente.login(
      q.ambiente,
      cert.certPem,
      descifrar(cert.keyCifrada, clave, ctx),
      servicio,
    )
  } catch (e) {
    if (e instanceof ArcaError && YA_TIENE_TA.test(`${e.codigo ?? ''} ${e.message}`)) {
      throw new ArcaError(
        'ARCA ya le dio una autorización a este certificado (¿el sistema anterior sigue usándolo?). Se reintenta solo cuando venza (hasta 12 h).',
        'ta_vigente',
      )
    }
    throw e
  }
  const expira = new Date(nuevo.expiracion)
  const valores = {
    comercioId: q.comercioId,
    cuit: q.cuit,
    ambiente: q.ambiente,
    servicio,
    tokenCifrado: cifrar(nuevo.token, clave, ctx),
    signCifrado: cifrar(nuevo.sign, clave, ctx),
    expira: Number.isNaN(expira.getTime()) ? new Date(ahora.getTime() + 11 * 3_600_000) : expira,
    createdAt: ahora,
  }
  await db
    .insert(arcaTokens)
    .values(valores)
    .onConflictDoUpdate({
      target: [arcaTokens.comercioId, arcaTokens.cuit, arcaTokens.ambiente, arcaTokens.servicio],
      set: valores,
    })
  return { cuit: q.cuit, ticket: nuevo }
}

// ---------------------------------------------------------------------------
// Autocompletar datos fiscales desde ARCA
// ---------------------------------------------------------------------------

export interface DatosFiscalesArca {
  /** Points of sale enabled for web services, lowest first (blocked/retired dropped). */
  puntosVenta: number[]
  razonSocial: string | null
  condicionIva: CondicionIva | null
  inicioActividades: string | null
  /** Whether the padrón (constancia de inscripción) lookup worked. */
  padron: 'ok' | 'no_autorizado' | 'error'
  /** ARCA's own message when the points-of-sale lookup failed (null on success). */
  aviso: string | null
}

/**
 * For the fiscal-data form: the points of sale (wsfe) plus the taxpayer's name, IVA condition and
 * activity start (padrón, which needs the cert authorized for `ws_sr_constancia_inscripcion`). The
 * two lookups are independent and neither blocks the form: a failure in either is reported (the
 * ARCA message for points of sale, a flag for padrón) instead of turning into a 500. Only a truly
 * unexpected (non-ARCA) error propagates.
 */
export async function autocompletarDatosFiscales(
  db: DbLike,
  cliente: ClienteArca,
  clave: Buffer,
  auth: { comercioId: string },
  q: { cuit: string; ambiente: AmbienteArca },
  ahora = new Date(),
): Promise<DatosFiscalesArca> {
  const base = { comercioId: auth.comercioId, cuit: q.cuit, ambiente: q.ambiente }
  const out: DatosFiscalesArca = {
    puntosVenta: [],
    razonSocial: null,
    condicionIva: null,
    inicioActividades: null,
    padron: 'ok',
    aviso: null,
  }

  try {
    const credWsfe = await credencialesArca(db, cliente, clave, base, ahora)
    out.puntosVenta = (await cliente.puntos(q.ambiente, credWsfe))
      .filter((p) => !p.bloqueado && !p.baja)
      .map((p) => p.numero)
      .sort((a, b) => a - b)
  } catch (e) {
    if (!(e instanceof ArcaError)) throw e
    out.aviso = e.message
  }

  try {
    const credPadron = await credencialesArca(db, cliente, clave, base, ahora, SERVICIO_PADRON)
    const d = await cliente.padron(q.ambiente, credPadron)
    out.razonSocial = d.razonSocial
    out.condicionIva = d.condicionIva
    out.inicioActividades = d.inicioActividades
  } catch (e) {
    // wsfe works for this cert, so a padrón failure is almost always "this certificate isn't
    // authorized for the constancia de inscripción service" in ARCA.
    out.padron = e instanceof ArcaError ? 'no_autorizado' : 'error'
  }
  return out
}

// ---------------------------------------------------------------------------
// Alta de comprobantes pendientes
// ---------------------------------------------------------------------------

/** yyyy-mm-dd in Argentina (UTC-3, no DST). */
export const fechaAr = (d: Date) => new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10)
const compacta = (f: string) => f.replaceAll('-', '')
const desdeCompacta = (f: string) =>
  /^\d{8}$/.test(f) ? `${f.slice(0, 4)}-${f.slice(4, 6)}-${f.slice(6, 8)}` : null

/**
 * Creates the missing vouchers of the comercio: an invoice for each completed sale of an
 * invoicing sede, a credit note for each cancelled sale with an authorized invoice. A sale
 * cancelled before its invoice went out just drops that invoice. Returns how many it made.
 */
export async function crearComprobantesPendientes(
  db: DbLike,
  comercioId: string,
  ventaIds?: string[],
): Promise<number> {
  const [comercio] = await db.select().from(comercios).where(eq(comercios.id, comercioId))
  if (!comercio) return 0
  const filtroVentas = ventaIds?.length ? inArray(ventas.id, ventaIds) : undefined

  // Sales of invoicing sedes, from their start time, without an invoice yet.
  const sinFactura = await db
    .select({
      venta: ventas,
      sedeCuit: sedes.cuit,
      sedeCondicion: sedes.condicionIva,
      puntoVenta: sedes.puntoVenta,
    })
    .from(ventas)
    .innerJoin(sedes, and(eq(sedes.comercioId, comercioId), eq(sedes.id, ventas.sedeId)))
    .where(
      and(
        eq(ventas.comercioId, comercioId),
        eq(ventas.estado, 'completada'),
        isNotNull(sedes.facturacionDesde),
        sql`${ventas.fecha} >= ${sedes.facturacionDesde}`,
        filtroVentas,
        // A vale is credit paid another day (in cash/debit/transfer, with no voucher at
        // collection), so it's treated like cash and never goes to ARCA. Invoice only sales
        // with at least one real non-cash payment (debit, credit, transfer, QR…).
        sql`exists (select 1 from ${ventaPagos} vp where vp.comercio_id = ${comercioId} and vp.venta_id = ${ventas.id} and vp.medio not in ('efectivo', 'vale'))`,
        sql`not exists (select 1 from ${comprobantes} c where c.venta_id = ${ventas.id} and c.asociado_id is null)`,
      ),
    )
    .orderBy(asc(ventas.fecha))
    .limit(500)

  let creados = 0
  if (sinFactura.length) {
    const items = await db
      .select({
        ventaId: ventaItems.ventaId,
        subtotal: ventaItems.subtotal,
        alicuotaIvaBps: ventaItems.alicuotaIvaBps,
      })
      .from(ventaItems)
      .where(
        and(
          eq(ventaItems.comercioId, comercioId),
          inArray(
            ventaItems.ventaId,
            sinFactura.map((f) => f.venta.id),
          ),
        ),
      )
    const filas: (typeof comprobantes.$inferInsert)[] = []
    for (const f of sinFactura) {
      const cuit = f.sedeCuit ?? comercio.cuit
      const condicion = f.sedeCuit ? f.sedeCondicion : (f.sedeCondicion ?? comercio.condicionIva)
      // Incomplete fiscal data: the panel shows it; the sales wait.
      if (!cuit || !condicion || !f.puntoVenta) continue
      const tipo = tipoFactura(condicion)
      const lineas = items.filter((i) => i.ventaId === f.venta.id)
      let d: ReturnType<typeof desgloseIva>
      try {
        d = desgloseIva(lineas, f.venta.descuento)
      } catch {
        continue
      }
      const esC = tipo === 11
      filas.push({
        comercioId,
        sedeId: f.venta.sedeId,
        cajaId: f.venta.cajaId,
        ventaId: f.venta.id,
        ambiente: comercio.ambiente,
        cuit,
        puntoVenta: f.puntoVenta,
        tipo,
        total: f.venta.total,
        neto: esC ? f.venta.total : d.neto,
        iva: esC ? 0 : d.iva,
        alicuotas: esC ? [] : d.alicuotas,
        createdAt: f.venta.fecha,
      })
    }
    if (filas.length) {
      const r = await db
        .insert(comprobantes)
        .values(filas)
        .onConflictDoNothing()
        .returning({ id: comprobantes.id })
      creados += r.length
    }
  }

  // Cancelled sales: drop an invoice that never went out; credit-note an authorized one.
  const anuladas = await db
    .select({ venta: ventas, factura: comprobantes })
    .from(ventas)
    .innerJoin(
      comprobantes,
      and(
        eq(comprobantes.comercioId, comercioId),
        eq(comprobantes.ventaId, ventas.id),
        isNull(comprobantes.asociadoId),
      ),
    )
    .where(
      and(
        eq(ventas.comercioId, comercioId),
        eq(ventas.estado, 'anulada'),
        filtroVentas,
        sql`not exists (select 1 from ${comprobantes} nc where nc.asociado_id = ${comprobantes.id})`,
        or(eq(comprobantes.estado, 'autorizado'), eq(comprobantes.estado, 'pendiente')),
      ),
    )
    .limit(500)
  for (const { venta, factura } of anuladas) {
    if (factura.estado === 'pendiente') {
      await db
        .update(comprobantes)
        .set({ estado: 'rechazado', observaciones: 'La venta se anuló antes de facturarse' })
        .where(and(eq(comprobantes.id, factura.id), eq(comprobantes.estado, 'pendiente')))
      continue
    }
    const r = await db
      .insert(comprobantes)
      .values({
        comercioId,
        sedeId: factura.sedeId,
        cajaId: factura.cajaId,
        ventaId: venta.id,
        asociadoId: factura.id,
        ambiente: factura.ambiente,
        cuit: factura.cuit,
        puntoVenta: factura.puntoVenta,
        tipo: tipoNotaCredito(factura.tipo as TipoComprobante),
        total: factura.total,
        neto: factura.neto,
        iva: factura.iva,
        alicuotas: factura.alicuotas,
        createdAt: venta.updatedAt,
      })
      .onConflictDoNothing()
      .returning({ id: comprobantes.id })
    creados += r.length
  }
  return creados
}

// ---------------------------------------------------------------------------
// Pedido del CAE
// ---------------------------------------------------------------------------

const LEASE_MS = 2 * 60_000
/** Retry delays after an error: 1 min, 2, 4… up to 1 h. */
const espera = (intentos: number) => Math.min(60_000 * 2 ** Math.max(0, intentos - 1), 3_600_000)

async function tomarSecuencia(db: DbLike, c: Comprobante, ahora: Date): Promise<boolean> {
  const clave = {
    cuit: c.cuit,
    ambiente: c.ambiente,
    puntoVenta: c.puntoVenta,
    tipo: c.tipo,
  }
  await db.insert(arcaSecuencias).values(clave).onConflictDoNothing()
  const r = await db
    .update(arcaSecuencias)
    .set({ bloqueadoHasta: new Date(ahora.getTime() + LEASE_MS) })
    .where(
      and(
        eq(arcaSecuencias.cuit, c.cuit),
        eq(arcaSecuencias.ambiente, c.ambiente),
        eq(arcaSecuencias.puntoVenta, c.puntoVenta),
        eq(arcaSecuencias.tipo, c.tipo),
        or(isNull(arcaSecuencias.bloqueadoHasta), lte(arcaSecuencias.bloqueadoHasta, ahora)),
      ),
    )
    .returning({ cuit: arcaSecuencias.cuit })
  return r.length > 0
}

async function soltarSecuencia(db: DbLike, c: Comprobante) {
  await db
    .update(arcaSecuencias)
    .set({ bloqueadoHasta: null })
    .where(
      and(
        eq(arcaSecuencias.cuit, c.cuit),
        eq(arcaSecuencias.ambiente, c.ambiente),
        eq(arcaSecuencias.puntoVenta, c.puntoVenta),
        eq(arcaSecuencias.tipo, c.tipo),
      ),
    )
}

/** Concept "productos": the date can't be more than 5 days back, nor before the last one. */
async function fechaComprobante(
  cliente: ClienteArca,
  credenciales: AuthWsfe,
  c: Comprobante,
  ultimo: number,
  ahora: Date,
): Promise<string> {
  const hoy = fechaAr(ahora)
  const minima = fechaAr(new Date(ahora.getTime() - 5 * 86_400_000))
  let fecha = fechaAr(c.createdAt)
  if (fecha >= hoy) return hoy
  if (fecha < minima) fecha = minima
  if (ultimo > 0) {
    const previo = await cliente.consultar(
      c.ambiente,
      credenciales,
      c.puntoVenta,
      c.tipo as TipoComprobante,
      ultimo,
    )
    const f = desdeCompacta(previo.fecha)
    if (f && f > fecha) fecha = f
  }
  return fecha
}

async function guardar(db: DbLike, id: string, set: Partial<typeof comprobantes.$inferInsert>) {
  const [c] = await db.update(comprobantes).set(set).where(eq(comprobantes.id, id)).returning()
  return c!
}

/** ARCA's own validation errors (numeric codes) are final; 10016 = the number isn't next. */
const esRechazoDeArca = (e: unknown): e is ArcaError =>
  e instanceof ArcaError && /^\d+$/.test(e.codigo ?? '')

/**
 * Requests the CAE of one voucher. Returns it as stored afterwards, or null when another
 * process holds its sequence.
 */
export async function procesarComprobante(
  db: DbLike,
  cliente: ClienteArca,
  clave: Buffer,
  id: string,
  ahora = new Date(),
): Promise<Comprobante | null> {
  const [c] = await db.select().from(comprobantes).where(eq(comprobantes.id, id))
  if (!c || c.estado === 'autorizado' || c.estado === 'rechazado') return c ?? null
  if (!(await tomarSecuencia(db, c, ahora))) return null
  const tipo = c.tipo as TipoComprobante
  const fallo = (e: unknown, estado: 'pendiente' | 'en_proceso' = 'pendiente') =>
    guardar(db, c.id, {
      estado,
      intentos: c.intentos + 1,
      proximoIntento: new Date(ahora.getTime() + espera(c.intentos + 1)),
      observaciones: e instanceof Error ? e.message : String(e),
      ...(estado === 'pendiente' ? { numero: null, fecha: null } : {}),
    })
  try {
    let credenciales: AuthWsfe
    try {
      credenciales = await credencialesArca(db, cliente, clave, c, ahora)
    } catch (e) {
      return await fallo(e, c.estado)
    }

    // A previous attempt may have reached ARCA: ask before requesting again.
    if (c.estado === 'en_proceso' && c.numero !== null) {
      try {
        const previo = await cliente.consultar(
          c.ambiente,
          credenciales,
          c.puntoVenta,
          tipo,
          c.numero,
        )
        if (previo.cae && previo.total === c.total) {
          return await guardar(db, c.id, {
            estado: 'autorizado',
            cae: previo.cae,
            caeVencimiento: desdeCompacta(previo.caeVencimiento),
            fecha: desdeCompacta(previo.fecha) ?? c.fecha,
            autorizadoEn: ahora,
            observaciones: null,
          })
        }
        // That number belongs to another voucher (e.g. the old system): request anew.
      } catch (e) {
        // 602 = no voucher with that number: it never got there.
        if (!(e instanceof ArcaError && e.codigo === '602')) return await fallo(e, 'en_proceso')
      }
    }

    let numero: number
    let fecha: string
    try {
      const ultimo = await cliente.ultimo(c.ambiente, credenciales, c.puntoVenta, tipo)
      numero = ultimo + 1
      fecha = await fechaComprobante(cliente, credenciales, c, ultimo, ahora)
    } catch (e) {
      return await fallo(e)
    }
    let asociado: SolicitudCae['asociado']
    if (c.asociadoId) {
      const [f] = await db.select().from(comprobantes).where(eq(comprobantes.id, c.asociadoId))
      if (!f?.numero || !f.fecha) return await fallo('Falta la factura que anula')
      asociado = {
        tipo: f.tipo as TipoComprobante,
        puntoVenta: f.puntoVenta,
        numero: f.numero,
        fecha: compacta(f.fecha),
        cuit: f.cuit,
      }
    }
    // Reserved and committed before the request: a crash leaves a trace to check.
    await guardar(db, c.id, { estado: 'en_proceso', numero, fecha })

    let r: RespuestaCae
    try {
      r = await cliente.solicitar(c.ambiente, credenciales, {
        puntoVenta: c.puntoVenta,
        tipo,
        numero,
        fecha: compacta(fecha),
        total: c.total,
        iva: c.iva,
        alicuotas: c.alicuotas as AlicuotaDesglose[],
        asociado,
      })
    } catch (e) {
      if (esRechazoDeArca(e)) {
        if (e.codigo === '10016') return await fallo(e)
        return await guardar(db, c.id, {
          estado: 'rechazado',
          numero: null,
          observaciones: e.message,
        })
      }
      return await fallo(e, 'en_proceso')
    }
    if (r.aprobado) {
      return await guardar(db, c.id, {
        estado: 'autorizado',
        cae: r.cae,
        caeVencimiento: desdeCompacta(r.vencimiento),
        autorizadoEn: ahora,
        observaciones: r.observaciones.join(' · ') || null,
      })
    }
    return await guardar(db, c.id, {
      estado: 'rechazado',
      numero: null,
      observaciones: r.observaciones.join(' · ') || 'ARCA rechazó el comprobante',
    })
  } finally {
    await soltarSecuencia(db, c)
  }
}

/** One run per comercio at a time in this process (the sequence lease covers the rest). */
const enCurso = new Map<string, Promise<number>>()

/**
 * Creates the missing vouchers and requests the due ones, oldest sale first. Returns how
 * many got authorized.
 */
export function procesarPendientes(
  db: DbLike,
  cliente: ClienteArca,
  clave: Buffer,
  comercioId: string,
  { limite = 50, ahora = new Date() }: { limite?: number; ahora?: Date } = {},
): Promise<number> {
  const previa = enCurso.get(comercioId)
  if (previa) return previa
  const corrida = (async () => {
    await crearComprobantesPendientes(db, comercioId)
    const due = await db
      .select({ id: comprobantes.id })
      .from(comprobantes)
      .where(
        and(
          eq(comprobantes.comercioId, comercioId),
          inArray(comprobantes.estado, ['pendiente', 'en_proceso']),
          or(isNull(comprobantes.proximoIntento), lte(comprobantes.proximoIntento, ahora)),
        ),
      )
      .orderBy(asc(comprobantes.createdAt), asc(comprobantes.id))
      .limit(limite)
    let autorizados = 0
    for (const { id } of due) {
      const r = await procesarComprobante(db, cliente, clave, id, ahora)
      if (r?.estado === 'autorizado') autorizados++
    }
    return autorizados
  })().finally(() => enCurso.delete(comercioId))
  enCurso.set(comercioId, corrida)
  return corrida
}
