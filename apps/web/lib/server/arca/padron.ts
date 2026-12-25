import { CONDICIONES_IVA, type CondicionIva } from '@kiosco/shared'
import { URLS_ARCA, escaparXml, postSoap, type AmbienteArca } from './soap'
import type { AuthWsfe } from './wsfe'

/**
 * Padrón constancia de inscripción (ws_sr_constancia_inscripcion, personaServiceA5): with a TA
 * for that service, `getPersona_v2` returns the taxpayer's registered data. The certificate must
 * be authorized for this web service in ARCA (Administrador de Relaciones), separate from wsfe.
 */

export const SERVICIO_PADRON = 'ws_sr_constancia_inscripcion'

const NS = 'http://a5.soap.ws.server.puc.sr/'

export interface DatosPadron {
  razonSocial: string | null
  condicionIva: CondicionIva | null
  /** yyyy-mm-dd (first day of the earliest registered activity's period). */
  inicioActividades: string | null
}

export function sobrePersona(
  cuitRepresentada: string,
  idPersona: string,
  token: string,
  sign: string,
): string {
  return [
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"',
    ` xmlns:a5="${NS}">`,
    '<soapenv:Header/><soapenv:Body><a5:getPersona_v2>',
    `<token>${escaparXml(token)}</token>`,
    `<sign>${escaparXml(sign)}</sign>`,
    `<cuitRepresentada>${escaparXml(cuitRepresentada)}</cuitRepresentada>`,
    `<idPersona>${escaparXml(idPersona)}</idPersona>`,
    '</a5:getPersona_v2></soapenv:Body></soapenv:Envelope>',
  ].join('')
}

function texto(v: unknown): string | null {
  if (v == null) return null
  const s = String(v).trim()
  return s && s.toUpperCase() !== 'NULL' ? s : null
}

/** A child may come as an object or an array: always return an array. */
function lista(v: unknown): Record<string, unknown>[] {
  if (Array.isArray(v)) return v as Record<string, unknown>[]
  if (v && typeof v === 'object') return [v as Record<string, unknown>]
  return []
}

/** YYYYMM → yyyy-mm-01. */
function periodoAFecha(periodo: unknown): string | null {
  const s = String(periodo ?? '').trim()
  if (!/^\d{6}$/.test(s)) return null
  const mes = Number(s.slice(4, 6))
  if (mes < 1 || mes > 12) return null
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-01`
}

export function parsearPersona(cuerpo: Record<string, unknown>): DatosPadron {
  const vacio: DatosPadron = { razonSocial: null, condicionIva: null, inicioActividades: null }
  const resp = cuerpo.getPersona_v2Response as Record<string, unknown> | undefined
  const persona = (resp?.personaReturn ?? resp?.persona) as Record<string, unknown> | undefined
  const generales = persona?.datosGenerales as Record<string, unknown> | undefined
  if (!generales) return vacio

  const razonSocial =
    texto(generales.razonSocial) ??
    ([texto(generales.apellido), texto(generales.nombre)].filter(Boolean).join(' ') || null)

  const mono = persona?.datosMonotributo as Record<string, unknown> | undefined
  const general = persona?.datosRegimenGeneral as Record<string, unknown> | undefined
  const condicionIva: CondicionIva | null = mono
    ? 'monotributo'
    : general
      ? 'responsable_inscripto'
      : null

  const periodos = [...lista(mono?.actividad), ...lista(general?.actividad)]
    .map((a) => periodoAFecha(a.periodo))
    .filter((f): f is string => f !== null)
    .sort()
  const inicioActividades = periodos[0] ?? null

  return {
    razonSocial,
    condicionIva: condicionIva && CONDICIONES_IVA.includes(condicionIva) ? condicionIva : null,
    inicioActividades,
  }
}

/** Looks up the certificate holder's own CUIT (cuitRepresentada = idPersona). */
export async function consultaPadron(
  ambiente: AmbienteArca,
  credenciales: AuthWsfe,
): Promise<DatosPadron> {
  const sobre = sobrePersona(
    credenciales.cuit,
    credenciales.cuit,
    credenciales.ticket.token,
    credenciales.ticket.sign,
  )
  return parsearPersona(await postSoap(URLS_ARCA[ambiente].padron, '', sobre))
}
