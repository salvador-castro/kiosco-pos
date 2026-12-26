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
import {
  comprobantePorId,
  comprobantesDeVenta,
  encolarImpresion,
  guardarComprobantes,
  marcarImpresa,
  seFactura,
  type ClaseFiscal,
  type ComprobanteLocal,
} from '@/db/repos/fiscal'
import { servidor } from '@/lib/servidor'
import { subir } from '@/sync/motor'
import { armarComanda } from './comanda'
import { armarFactura, type ComprobanteTicket } from './factura'
import { aEscPos, armarTicket, aTexto, bytesAbrirCajon, texto, type Linea } from './ticket'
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

/** How long a sale waits for its invoice before printing the plain ticket instead. */
const ESPERA_FACTURA_MS = 12_000

/**
 * Uploads what's pending (the sale) and asks the server for the sale's vouchers, stored
 * here. Throws when offline; the caller decides what to print.
 */
export async function pedirComprobantes(ventaId: string): Promise<void> {
  await subir(db, { push: servidor.syncPush })
  const r = await servidor.arcaFacturar(ventaId)
  await guardarComprobantes(db, r.comprobantes)
}

/** Waits at most `ms`; a late answer is still stored (the queue offers it later). */
async function conLimite(p: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limite = new Promise<void>((_, rechazar) => {
    timer = setTimeout(() => rechazar(new Error('ARCA no respondió a tiempo')), ms)
  })
  try {
    await Promise.race([p, limite])
  } finally {
    clearTimeout(timer)
  }
}

/** A stored voucher, ready for paper (null if it isn't authorized). */
async function comprobanteTicket(c: ComprobanteLocal | null): Promise<ComprobanteTicket | null> {
  if (!c || c.estado !== 'autorizado' || !c.cae || c.numero === null || !c.fecha) return null
  const a = c.asociadoId ? await comprobantePorId(db, c.asociadoId) : null
  return {
    ambiente: c.ambiente,
    cuit: c.cuit,
    tipo: c.tipo,
    puntoVenta: c.puntoVenta,
    numero: c.numero,
    fecha: c.fecha,
    total: c.total,
    iva: c.iva,
    cae: c.cae,
    caeVencimiento: c.caeVencimiento,
    asociado:
      a && a.numero !== null ? { tipo: a.tipo, puntoVenta: a.puntoVenta, numero: a.numero } : null,
  }
}

export type ResultadoImpresionVenta = ResultadoImpresion & {
  /** The sale is invoiced but its invoice isn't authorized yet: the plain ticket went out. */
  facturaPendiente?: boolean
}

/**
 * Prints a sale: its invoice when the sede invoices (asks the server for it, waiting a
 * few seconds), otherwise the plain ticket. Without the invoice in time, the plain ticket
 * goes out and the invoice is queued to print when it's authorized. `abrirCajon` kicks
 * the drawer (right away when it has to wait for the invoice).
 *
 * `soloSiFactura`: print only the invoice, never a ticket/comanda fallback. Used for a sale
 * paid entirely with a vale, where the vale is the paper the customer signs: if the sale is
 * invoiced the factura still comes out, and if it isn't (or ARCA hasn't answered yet) nothing
 * else is printed.
 */
export async function imprimirVenta(
  ventaId: string,
  { reimpresion = false, abrirCajon: cajon = false, soloSiFactura = false } = {},
): Promise<ResultadoImpresionVenta> {
  let factura: ComprobanteTicket | null = null
  let facturaPendiente = false
  try {
    if (await seFactura(db, ventaId)) {
      factura = await comprobanteTicket((await comprobantesDeVenta(db, ventaId)).factura)
      if (!factura) {
        // The customer is waiting for the change: open the drawer before asking ARCA.
        if (cajon) {
          cajon = false
          void abrirCajon().then((r) => !r.ok && avisarErrorImpresion(r))
        }
        await conLimite(pedirComprobantes(ventaId), ESPERA_FACTURA_MS).catch(() => undefined)
        factura = await comprobanteTicket((await comprobantesDeVenta(db, ventaId)).factura)
      }
      if (!factura) {
        facturaPendiente = true
        if (!reimpresion) await encolarImpresion(db, ventaId, 'factura')
      }
    }
  } catch {
    // Unknown fiscal state: never block the sale's paper.
  }

  // Vale-only sale: only the invoice itself prints. Not invoiced (factura null and nothing
  // pending), or still pending (already queued above): print no ticket, the vale is the paper.
  if (soloSiFactura && !factura) {
    return { ok: true, facturaPendiente }
  }

  let lineas: Linea[] | null = null
  let ancho = 48
  try {
    const [cfg, venta] = await Promise.all([leerConfig(db), ventaParaTicket(db, ventaId)])
    ancho = cfg.ancho_ticket
    // A cash-only sale isn't invoiced (seFactura is false): it prints a comanda, not the ticket.
    const soloEfectivo = venta.pagos.length > 0 && venta.pagos.every((p) => p.medio === 'efectivo')
    const opc = { ancho, pie: cfg.ticket_pie, reimpresion }
    lineas = factura
      ? armarFactura(venta, factura, opc)
      : soloEfectivo
        ? armarComanda(venta, opc)
        : armarTicket(venta, opc)
    if (facturaPendiente) {
      lineas.push({ tipo: 'blanco' }, texto('La factura se entrega aparte', 'centro'))
    }
    if (!cfg.impresora) {
      return {
        ok: false,
        error: 'No hay una impresora configurada (Ajustes → Impresora)',
        vista: { texto: aTexto(lineas, ancho), ancho },
        facturaPendiente,
      }
    }
    const bytes = aEscPos(lineas, { ancho, pagina: cfg.pagina_codigos, abrirCajon: cajon })
    await enviarAImpresora(
      cfg.impresora,
      bytes,
      factura
        ? `Factura ${factura.numero}`
        : `${soloEfectivo ? 'Comanda' : 'Ticket'} ${venta.venta.numero}`,
    )
    if (factura) await marcarImpresa(db, ventaId, 'factura')
    return { ok: true, facturaPendiente }
  } catch (e) {
    return {
      ok: false,
      error: mensajeError(e),
      vista: lineas ? { texto: aTexto(lineas, ancho), ancho } : null,
      facturaPendiente,
    }
  }
}

/**
 * Prints a queued voucher (invoice or credit note) of a sale, already authorized; on
 * success it leaves the queue.
 */
export async function imprimirComprobante(
  ventaId: string,
  clase: ClaseFiscal,
  { reimpresion = false } = {},
): Promise<ResultadoImpresion> {
  const cs = await comprobantesDeVenta(db, ventaId)
  const c = await comprobanteTicket(clase === 'factura' ? cs.factura : cs.notaCredito)
  if (!c) return { ok: false, error: 'El comprobante todavía no está autorizado', vista: null }
  const r = await imprimirLineas(
    async (ancho) => {
      const cfg = await leerConfig(db)
      return armarFactura(await ventaParaTicket(db, ventaId), c, {
        ancho,
        pie: cfg.ticket_pie,
        reimpresion,
      })
    },
    `${clase === 'factura' ? 'Factura' : 'Nota de crédito'} ${c.numero}`,
  )
  if (r.ok) await marcarImpresa(db, ventaId, clase)
  return r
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
