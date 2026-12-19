import forge from 'node-forge'
import { ArcaError, URLS_ARCA, escaparXml, parsearXml, postSoap, type AmbienteArca } from './soap'

/**
 * WSAA (authentication): a TRA signed as CMS/PKCS#7 with the taxpayer's certificate is
 * exchanged for a TA (token + sign) valid for ~12 h. ARCA refuses a new TA while one is
 * still valid, so callers must cache it (Fase 3: `arca_tokens`).
 */

export interface TicketAcceso {
  token: string
  sign: string
  /** ISO-8601, as ARCA returns it. */
  expiracion: string
}

/** Argentina has no DST: a fixed -03:00 offset is exact. */
export function fechaArca(fecha: Date): string {
  const local = new Date(fecha.getTime() - 3 * 3_600_000)
  return `${local.toISOString().slice(0, 19)}-03:00`
}

/** Login ticket request. A 10-minute window on each side absorbs clock skew. */
export function crearTra(servicio: string, ahora = new Date()): string {
  const desde = new Date(ahora.getTime() - 10 * 60_000)
  const hasta = new Date(ahora.getTime() + 10 * 60_000)
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<loginTicketRequest version="1.0">',
    '<header>',
    `<uniqueId>${Math.floor(ahora.getTime() / 1000)}</uniqueId>`,
    `<generationTime>${fechaArca(desde)}</generationTime>`,
    `<expirationTime>${fechaArca(hasta)}</expirationTime>`,
    '</header>',
    `<service>${escaparXml(servicio)}</service>`,
    '</loginTicketRequest>',
  ].join('')
}

/** Standard OIDs, spelled out: forge's `oids` map is typed as possibly undefined. */
const OID = {
  sha256: '2.16.840.1.101.3.4.2.1',
  data: '1.2.840.113549.1.7.1',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
} as const

/** Signs the TRA as an attached CMS (SignedData with the content), base64 DER. */
export function firmarTra(tra: string, certPem: string, keyPem: string): string {
  const cert = forge.pki.certificateFromPem(certPem)
  const key = forge.pki.privateKeyFromPem(keyPem)
  const p7 = forge.pkcs7.createSignedData()
  p7.content = forge.util.createBuffer(tra, 'utf8')
  p7.addCertificate(cert)
  p7.addSigner({
    key,
    certificate: cert,
    digestAlgorithm: OID.sha256,
    authenticatedAttributes: [
      { type: OID.contentType, value: OID.data },
      { type: OID.messageDigest },
      { type: OID.signingTime },
    ],
  })
  p7.sign()
  return forge.util.encode64(forge.asn1.toDer(p7.toAsn1()).getBytes())
}

export function sobreLoginCms(cms: string): string {
  return [
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"',
    ' xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov">',
    '<soapenv:Header/><soapenv:Body><wsaa:loginCms>',
    `<wsaa:in0>${cms}</wsaa:in0>`,
    '</wsaa:loginCms></soapenv:Body></soapenv:Envelope>',
  ].join('')
}

/** Reads the TA out of the loginCms body (the ticket comes as escaped XML). */
export function parsearLoginCms(cuerpo: Record<string, unknown>): TicketAcceso {
  const respuesta = cuerpo.loginCmsResponse as Record<string, unknown> | undefined
  const ticketXml = respuesta?.loginCmsReturn
  if (typeof ticketXml !== 'string' || !ticketXml) {
    throw new ArcaError('WSAA no devolvió un ticket de acceso')
  }
  const ticket = parsearXml(ticketXml).loginTicketResponse as Record<string, unknown> | undefined
  const header = ticket?.header as Record<string, unknown> | undefined
  const credenciales = ticket?.credentials as Record<string, unknown> | undefined
  const token = credenciales?.token
  const sign = credenciales?.sign
  if (typeof token !== 'string' || typeof sign !== 'string') {
    throw new ArcaError('El ticket de acceso de WSAA no trae token y sign')
  }
  return { token, sign, expiracion: String(header?.expirationTime ?? '') }
}

export async function loginCms(opciones: {
  ambiente: AmbienteArca
  certPem: string
  keyPem: string
  servicio?: string
}): Promise<TicketAcceso> {
  const cms = firmarTra(crearTra(opciones.servicio ?? 'wsfe'), opciones.certPem, opciones.keyPem)
  const cuerpo = await postSoap(URLS_ARCA[opciones.ambiente].wsaa, '', sobreLoginCms(cms))
  return parsearLoginCms(cuerpo)
}
