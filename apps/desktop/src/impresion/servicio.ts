/**
 * Glue between the app and the printer: loads the sale and the settings, builds the
 * ticket and sends the bytes to the Rust RAW command. A print failure never undoes a
 * sale: callers show the error with a preview instead.
 */
import { invoke } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { create } from 'zustand'
import { db } from '@/db/client'
import { leerConfig } from '@/db/repos/config'
import { cabeceraImpresion, resumenTurno, zDiario, type ResumenTurno } from '@/db/repos/turnos'
import { ventaParaTicket } from '@/db/repos/ventas'
import type { Actor } from '@/db/repos/comun'
import { mensajeError } from '@/lib/errores'
import { aEscPos, armarTicket, aTexto, bytesAbrirCajon, type Linea } from './ticket'
import { armarComprobanteCobroVale, armarVale, type CobroValeImpresion } from './vale'
import {
  armarComprobanteMovimiento,
  armarZDiario,
  armarZTurno,
  type MovimientoImpresion,
} from './z'

export type ResultadoImpresion =
  { ok: true } | { ok: false; error: string; vista: { texto: string; ancho: number } | null }

export function enviarAImpresora(impresora: string, bytes: Uint8Array, documento: string) {
  return invoke<null>('imprimir_raw', { impresora, bytes: Array.from(bytes), documento })
}

export const listarImpresoras = () => invoke<string[]>('impresoras_listar')

/** Preview dialog state (mounted once in the session layout). */
export interface Vista {
  texto: string
  ancho: number
  /** Dialog title (default: ticket). */
  titulo?: string
}

export const useVistaPrevia = create<{ vista: Vista | null }>()(() => ({
  vista: null,
}))
export const mostrarVistaPrevia = (vista: Vista) => useVistaPrevia.setState({ vista })

/** Prints a sale's ticket. `abrirCajon` kicks the drawer in the same job. */
export async function imprimirVenta(
  ventaId: string,
  { reimpresion = false, abrirCajon = false } = {},
): Promise<ResultadoImpresion> {
  let lineas: Linea[] | null = null
  let ancho = 48
  try {
    const [cfg, venta] = await Promise.all([leerConfig(db), ventaParaTicket(db, ventaId)])
    ancho = cfg.ancho_ticket
    lineas = armarTicket(venta, { ancho, pie: cfg.ticket_pie, reimpresion })
    if (!cfg.impresora) {
      return {
        ok: false,
        error: 'No hay una impresora configurada (Ajustes → Impresora)',
        vista: { texto: aTexto(lineas, ancho), ancho },
      }
    }
    const bytes = aEscPos(lineas, { ancho, pagina: cfg.pagina_codigos, abrirCajon })
    await enviarAImpresora(cfg.impresora, bytes, `Ticket ${venta.venta.numero}`)
    return { ok: true }
  } catch (e) {
    return {
      ok: false,
      error: mensajeError(e),
      vista: lineas ? { texto: aTexto(lineas, ancho), ancho } : null,
    }
  }
}

/** Drawer kick alone (cash sale without ticket, or authorized manual opening). */
export async function abrirCajon(): Promise<ResultadoImpresion> {
  try {
    const cfg = await leerConfig(db)
    if (!cfg.impresora) {
      return {
        ok: false,
        error: 'El cajón se abre por la impresora: configurala en Ajustes',
        vista: null,
      }
    }
    await enviarAImpresora(cfg.impresora, bytesAbrirCajon(cfg.pagina_codigos), 'Abrir cajón')
    return { ok: true }
  } catch (e) {
    return { ok: false, error: mensajeError(e), vista: null }
  }
}

/** Error toast with a "Ver ticket" action (and an optional retry). */
export function avisarErrorImpresion(
  r: Extract<ResultadoImpresion, { ok: false }>,
  reintentar?: () => void,
) {
  const vista = r.vista
  toast.error(`No se pudo imprimir: ${r.error}`, {
    duration: 10_000,
    ...(vista ? { action: { label: 'Ver ticket', onClick: () => mostrarVistaPrevia(vista) } } : {}),
    ...(reintentar ? { cancel: { label: 'Reintentar', onClick: reintentar } } : {}),
  })
}

/**
 * Prints any report built as lines. Without a configured printer (or on error) returns the
 * preview so the caller can show it.
 */
export async function imprimirLineas(
  armar: (ancho: number) => Linea[] | Promise<Linea[]>,
  documento: string,
  { abrirCajon = false } = {},
): Promise<ResultadoImpresion> {
  let lineas: Linea[] | null = null
  let ancho = 48
  try {
    const cfg = await leerConfig(db)
    ancho = cfg.ancho_ticket
    lineas = await armar(ancho)
    if (!cfg.impresora) {
      return {
        ok: false,
        error: 'No hay una impresora configurada (Ajustes → Impresora)',
        vista: { texto: aTexto(lineas, ancho), ancho },
      }
    }
    await enviarAImpresora(
      cfg.impresora,
      aEscPos(lineas, { ancho, pagina: cfg.pagina_codigos, abrirCajon }),
      documento,
    )
    return { ok: true }
  } catch (e) {
    return {
      ok: false,
      error: mensajeError(e),
      vista: lineas ? { texto: aTexto(lineas, ancho), ancho } : null,
    }
  }
}

/** Preview text of a report (screen only). */
export async function vistaLineas(armar: (ancho: number) => Linea[] | Promise<Linea[]>) {
  const cfg = await leerConfig(db)
  const lineas = await armar(cfg.ancho_ticket)
  return { texto: aTexto(lineas, cfg.ancho_ticket), ancho: cfg.ancho_ticket }
}

export const lineasZTurno = async (cajaId: string, resumen: ResumenTurno, ancho: number) =>
  armarZTurno(resumen, await cabeceraImpresion(db, cajaId), { ancho, impreso: new Date() })

export const imprimirZTurno = (cajaId: string, turnoId: string) =>
  imprimirLineas(
    async (ancho) => lineasZTurno(cajaId, await resumenTurno(db, turnoId), ancho),
    'Cierre de turno',
  )

export const lineasZDiario = async (
  actor: Actor,
  dia: string,
  desde: string,
  hasta: string,
  ancho: number,
) =>
  armarZDiario(
    await zDiario(db, actor, desde, hasta),
    await cabeceraImpresion(db, actor.cajaId),
    dia,
    {
      ancho,
      impreso: new Date(),
    },
  )

export const imprimirZDiario = (actor: Actor, dia: string, desde: string, hasta: string) =>
  imprimirLineas((ancho) => lineasZDiario(actor, dia, desde, hasta, ancho), `Cierre del día ${dia}`)

/** Withdrawal / deposit voucher; opens the drawer in the same job. */
export const imprimirMovimiento = (cajaId: string, m: MovimientoImpresion) =>
  imprimirLineas(
    async (ancho) =>
      armarComprobanteMovimiento(m, await cabeceraImpresion(db, cajaId), {
        ancho,
        impreso: new Date(),
      }),
    m.tipo === 'retiro' ? 'Retiro de efectivo' : 'Ingreso de efectivo',
    { abrirCajon: true },
  )

/** The vale to sign, from its sale (always printed: the kiosk keeps the signed paper). */
export const imprimirVale = (ventaId: string) =>
  imprimirLineas(async (ancho) => armarVale(await ventaParaTicket(db, ventaId), { ancho }), 'Vale')

/** Receipt of a vale payment; opens the drawer when it was paid in cash. */
export const imprimirCobroVale = (cajaId: string, c: CobroValeImpresion) =>
  imprimirLineas(
    async (ancho) => armarComprobanteCobroVale(c, await cabeceraImpresion(db, cajaId), { ancho }),
    `Pago de vale ${c.numero}`,
    { abrirCajon: c.medio === 'efectivo' },
  )
