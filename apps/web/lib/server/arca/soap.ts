import { XMLParser } from 'fast-xml-parser'
import { Agent, request } from 'node:https'

/** ARCA environments. Production issues real, legally valid documents. */
export type AmbienteArca = 'homologacion' | 'produccion'

export const URLS_ARCA: Record<AmbienteArca, { wsaa: string; wsfe: string; padron: string }> = {
  homologacion: {
    wsaa: 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms',
    wsfe: 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx',
    padron: 'https://awshomo.afip.gov.ar/sr-padron/webservices/personaServiceA5',
  },
  produccion: {
    wsaa: 'https://wsaa.afip.gov.ar/ws/services/LoginCms',
    wsfe: 'https://servicios1.afip.gov.ar/wsfev1/service.asmx',
    padron: 'https://aws.afip.gov.ar/sr-padron/webservices/personaServiceA5',
  },
}

/** Error raised by ARCA itself (SOAP fault or an `Errors` block), not by the network. */
export class ArcaError extends Error {
  readonly codigo?: string

  constructor(message: string, codigo?: string) {
    super(message)
    this.name = 'ArcaError'
    this.codigo = codigo
  }
}

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: true,
  // Keep tokens, CAEs and numbers as strings: callers convert what they need.
  parseTagValue: false,
  trimValues: true,
})

export function parsearXml(xml: string): Record<string, unknown> {
  return parser.parse(xml) as Record<string, unknown>
}

export function escaparXml(valor: string | number): string {
  return String(valor)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

/** Returns the SOAP Body content, or throws ArcaError on a SOAP fault. */
export function cuerpoSoap(xml: string): Record<string, unknown> {
  const doc = parsearXml(xml)
  const envelope = doc.Envelope as Record<string, unknown> | undefined
  const body = envelope?.Body as Record<string, unknown> | undefined
  if (!body) throw new ArcaError('Respuesta de ARCA sin cuerpo SOAP')
  const fault = body.Fault as Record<string, unknown> | undefined
  if (fault) {
    const codigo = String(fault.faultcode ?? '').replace(/^.*:/, '')
    throw new ArcaError(String(fault.faultstring ?? 'Error SOAP de ARCA'), codigo || undefined)
  }
  return body
}

/**
 * ARCA's servers negotiate a Diffie-Hellman key that OpenSSL 3 rejects at its default
 * security level ("dh key too small"). Lower it to 1 for these hosts only.
 */
const agenteArca = new Agent({ keepAlive: true, ciphers: 'DEFAULT@SECLEVEL=1' })

function post(url: string, headers: Record<string, string>, cuerpo: string, timeoutMs: number) {
  return new Promise<{ status: number; texto: string }>((resolver, rechazar) => {
    const req = request(
      url,
      { method: 'POST', agent: agenteArca, headers, signal: AbortSignal.timeout(timeoutMs) },
      (res) => {
        const partes: Buffer[] = []
        res.on('data', (p: Buffer) => partes.push(p))
        res.on('end', () =>
          resolver({ status: res.statusCode ?? 0, texto: Buffer.concat(partes).toString('utf8') }),
        )
        res.on('error', rechazar)
      },
    )
    req.on('error', rechazar)
    req.end(cuerpo)
  })
}

export async function postSoap(
  url: string,
  accion: string,
  sobre: string,
  timeoutMs = 30_000,
): Promise<Record<string, unknown>> {
  const { status, texto } = await post(
    url,
    {
      'Content-Type': 'text/xml; charset=utf-8',
      'Content-Length': String(Buffer.byteLength(sobre)),
      SOAPAction: `"${accion}"`,
    },
    sobre,
    timeoutMs,
  )
  // Faults come with HTTP 500: parse them before looking at the status.
  if (texto.includes('Envelope')) return cuerpoSoap(texto)
  throw new ArcaError(`ARCA respondió HTTP ${status} sin un sobre SOAP`)
}
