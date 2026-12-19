import { toArcaImporte } from '@kiosco/shared'
import { ArcaError, URLS_ARCA, escaparXml, postSoap, type AmbienteArca } from './soap'
import type { TicketAcceso } from './wsaa'

/**
 * WSFEv1: electronic invoices without item detail (Factura B / C to consumidor final) and
 * the credit notes that cancel them.
 */

const NS = 'http://ar.gov.afip.dif.FEV1/'

export const TIPO_COMPROBANTE = {
  facturaB: 6,
  notaCreditoB: 8,
  facturaC: 11,
  notaCreditoC: 13,
} as const
export type TipoComprobante = (typeof TIPO_COMPROBANTE)[keyof typeof TIPO_COMPROBANTE]

export interface AuthWsfe {
  ticket: TicketAcceso
  cuit: string
}

type Nodo = Record<string, unknown>

function sobre(operacion: string, contenido: string): string {
  return [
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"',
    ` xmlns:ar="${NS}">`,
    `<soapenv:Header/><soapenv:Body><ar:${operacion}>${contenido}</ar:${operacion}>`,
    '</soapenv:Body></soapenv:Envelope>',
  ].join('')
}

function auth({ ticket, cuit }: AuthWsfe): string {
  return [
    '<ar:Auth>',
    `<ar:Token>${escaparXml(ticket.token)}</ar:Token>`,
    `<ar:Sign>${escaparXml(ticket.sign)}</ar:Sign>`,
    `<ar:Cuit>${escaparXml(cuit)}</ar:Cuit>`,
    '</ar:Auth>',
  ].join('')
}

/** A single child may come as an object or as an array: always return an array. */
function lista(valor: unknown): Nodo[] {
  if (valor === undefined || valor === null || valor === '') return []
  return (Array.isArray(valor) ? valor : [valor]) as Nodo[]
}

/** Messages of an `Errors` / `Observaciones` block ("10016: ..."). */
export function mensajesArca(bloque: unknown, hijo: 'Err' | 'Obs'): string[] {
  return lista((bloque as Nodo | undefined)?.[hijo]).map((e) => `${e.Code}: ${e.Msg}`)
}

function resultado(cuerpo: Nodo, operacion: string): Nodo {
  const r = (cuerpo[`${operacion}Response`] as Nodo | undefined)?.[`${operacion}Result`]
  if (!r || typeof r !== 'object') throw new ArcaError(`WSFE no devolvió ${operacion}Result`)
  return r as Nodo
}

function lanzarErrores(r: Nodo): void {
  const errores = mensajesArca(r.Errors, 'Err')
  if (errores.length) throw new ArcaError(errores.join(' · '), errores[0]?.split(':')[0])
}

async function llamar(ambiente: AmbienteArca, operacion: string, contenido: string) {
  return resultado(
    await postSoap(URLS_ARCA[ambiente].wsfe, `${NS}${operacion}`, sobre(operacion, contenido)),
    operacion,
  )
}

/** Server health; needs no authentication. */
export async function feDummy(ambiente: AmbienteArca) {
  const r = await llamar(ambiente, 'FEDummy', '')
  return {
    appServer: String(r.AppServer ?? ''),
    dbServer: String(r.DbServer ?? ''),
    authServer: String(r.AuthServer ?? ''),
  }
}

export function parsearUltimoComprobante(r: Nodo): number {
  lanzarErrores(r)
  return Number(r.CbteNro ?? 0)
}

export async function ultimoComprobante(
  ambiente: AmbienteArca,
  credenciales: AuthWsfe,
  puntoVenta: number,
  tipo: TipoComprobante,
): Promise<number> {
  const r = await llamar(
    ambiente,
    'FECompUltimoAutorizado',
    `${auth(credenciales)}<ar:PtoVta>${puntoVenta}</ar:PtoVta><ar:CbteTipo>${tipo}</ar:CbteTipo>`,
  )
  return parsearUltimoComprobante(r)
}

export interface SolicitudCae {
  puntoVenta: number
  tipo: TipoComprobante
  numero: number
  /** yyyymmdd */
  fecha: string
  /** Total in centavos (enteros). */
  total: number
  /** VAT included in the total, in centavos. Factura C has none (monotributo). */
  iva: number
  /** For a credit note: the invoice it cancels (same CUIT). */
  asociado?: {
    tipo: TipoComprobante
    puntoVenta: number
    numero: number
    fecha: string
    cuit: string
  }
}

const CLASE_B: readonly number[] = [TIPO_COMPROBANTE.facturaB, TIPO_COMPROBANTE.notaCreditoB]

/**
 * Consumidor final, sin identificar (DocTipo 99, DocNro 0), concept "productos".
 * Factura B carries the 21% VAT breakdown; Factura C carries none.
 */
export function detalleCae(s: SolicitudCae): string {
  const esB = CLASE_B.includes(s.tipo)
  const neto = esB ? s.total - s.iva : s.total
  const iva = esB
    ? `<ar:Iva><ar:AlicIva><ar:Id>5</ar:Id><ar:BaseImp>${toArcaImporte(neto)}</ar:BaseImp>` +
      `<ar:Importe>${toArcaImporte(s.iva)}</ar:Importe></ar:AlicIva></ar:Iva>`
    : ''
  const a = s.asociado
  const asociado = a
    ? `<ar:CbtesAsoc><ar:CbteAsoc><ar:Tipo>${a.tipo}</ar:Tipo><ar:PtoVta>${a.puntoVenta}</ar:PtoVta>` +
      `<ar:Nro>${a.numero}</ar:Nro><ar:Cuit>${escaparXml(a.cuit)}</ar:Cuit>` +
      `<ar:CbteFch>${a.fecha}</ar:CbteFch></ar:CbteAsoc></ar:CbtesAsoc>`
    : ''
  return [
    '<ar:FeCAEReq>',
    `<ar:FeCabReq><ar:CantReg>1</ar:CantReg><ar:PtoVta>${s.puntoVenta}</ar:PtoVta>`,
    `<ar:CbteTipo>${s.tipo}</ar:CbteTipo></ar:FeCabReq>`,
    '<ar:FeDetReq><ar:FECAEDetRequest>',
    '<ar:Concepto>1</ar:Concepto><ar:DocTipo>99</ar:DocTipo><ar:DocNro>0</ar:DocNro>',
    `<ar:CbteDesde>${s.numero}</ar:CbteDesde><ar:CbteHasta>${s.numero}</ar:CbteHasta>`,
    `<ar:CbteFch>${s.fecha}</ar:CbteFch>`,
    `<ar:ImpTotal>${toArcaImporte(s.total)}</ar:ImpTotal>`,
    '<ar:ImpTotConc>0.00</ar:ImpTotConc>',
    `<ar:ImpNeto>${toArcaImporte(neto)}</ar:ImpNeto>`,
    '<ar:ImpOpEx>0.00</ar:ImpOpEx><ar:ImpTrib>0.00</ar:ImpTrib>',
    `<ar:ImpIVA>${toArcaImporte(esB ? s.iva : 0)}</ar:ImpIVA>`,
    '<ar:MonId>PES</ar:MonId><ar:MonCotiz>1</ar:MonCotiz>',
    // RG 5616: receiver's VAT condition, 5 = consumidor final.
    '<ar:CondicionIVAReceptorId>5</ar:CondicionIVAReceptorId>',
    asociado,
    iva,
    '</ar:FECAEDetRequest></ar:FeDetReq>',
    '</ar:FeCAEReq>',
  ].join('')
}

export type RespuestaCae =
  | { aprobado: true; cae: string; vencimiento: string; observaciones: string[] }
  | { aprobado: false; observaciones: string[] }

export function parsearCae(r: Nodo): RespuestaCae {
  lanzarErrores(r)
  const det = lista((r.FeDetResp as Nodo | undefined)?.FECAEDetResponse)[0]
  if (!det) throw new ArcaError('WSFE no devolvió el detalle del comprobante')
  const observaciones = mensajesArca(det.Observaciones, 'Obs')
  if (det.Resultado === 'A' && typeof det.CAE === 'string' && det.CAE) {
    return { aprobado: true, cae: det.CAE, vencimiento: String(det.CAEFchVto), observaciones }
  }
  return { aprobado: false, observaciones }
}

export async function solicitarCae(
  ambiente: AmbienteArca,
  credenciales: AuthWsfe,
  solicitud: SolicitudCae,
): Promise<RespuestaCae> {
  const r = await llamar(ambiente, 'FECAESolicitar', auth(credenciales) + detalleCae(solicitud))
  return parsearCae(r)
}

export interface ComprobanteEmitido {
  /** yyyymmdd */
  fecha: string
  /** Centavos. */
  total: number
  iva: number
  cae: string
}

/** ARCA amounts ("121.5") to centavos, without float drift. */
export function centavosDeArca(importe: unknown): number {
  const [enteros = '0', decimales = ''] = String(importe ?? '0').split('.')
  const signo = enteros.startsWith('-') ? -1 : 1
  return signo * (Math.abs(Number(enteros)) * 100 + Number(decimales.padEnd(2, '0').slice(0, 2)))
}

export function parsearConsulta(r: Nodo): ComprobanteEmitido {
  lanzarErrores(r)
  const c = r.ResultGet as Nodo | undefined
  if (!c) throw new ArcaError('WSFE no devolvió el comprobante')
  return {
    fecha: String(c.CbteFch),
    total: centavosDeArca(c.ImpTotal),
    iva: centavosDeArca(c.ImpIVA),
    cae: String(c.CodAutorizacion ?? ''),
  }
}

export async function consultarComprobante(
  ambiente: AmbienteArca,
  credenciales: AuthWsfe,
  puntoVenta: number,
  tipo: TipoComprobante,
  numero: number,
): Promise<ComprobanteEmitido> {
  const r = await llamar(
    ambiente,
    'FECompConsultar',
    `${auth(credenciales)}<ar:FeCompConsReq><ar:CbteTipo>${tipo}</ar:CbteTipo>` +
      `<ar:CbteNro>${numero}</ar:CbteNro><ar:PtoVta>${puntoVenta}</ar:PtoVta></ar:FeCompConsReq>`,
  )
  return parsearConsulta(r)
}

export interface PuntoVentaWs {
  numero: number
  emisionTipo: string
  bloqueado: boolean
  /** yyyymmdd, or null while active. */
  baja: string | null
}

/** Points of sale enabled for web services. ARCA answers error 602 when there are none. */
export function parsearPuntosVenta(r: Nodo): PuntoVentaWs[] {
  const errores = lista((r.Errors as Nodo | undefined)?.Err)
  if (errores.length === 1 && String(errores[0]?.Code) === '602') return []
  lanzarErrores(r)
  return lista((r.ResultGet as Nodo | undefined)?.PtoVenta).map((p) => ({
    numero: Number(p.Nro),
    emisionTipo: String(p.EmisionTipo ?? ''),
    bloqueado: String(p.Bloqueado).toUpperCase() === 'S',
    baja: p.FchBaja && p.FchBaja !== 'NULL' ? String(p.FchBaja) : null,
  }))
}

export async function puntosVentaWs(
  ambiente: AmbienteArca,
  credenciales: AuthWsfe,
): Promise<PuntoVentaWs[]> {
  return parsearPuntosVenta(await llamar(ambiente, 'FEParamGetPtosVenta', auth(credenciales)))
}
