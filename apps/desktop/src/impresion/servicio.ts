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
import { ventaParaTicket } from '@/db/repos/ventas'
import { mensajeError } from '@/lib/errores'
import { aEscPos, armarTicket, aTexto, bytesAbrirCajon, type Linea } from './ticket'

export type ResultadoImpresion =
  { ok: true } | { ok: false; error: string; vista: { texto: string; ancho: number } | null }

export function enviarAImpresora(impresora: string, bytes: Uint8Array, documento: string) {
  return invoke<null>('imprimir_raw', { impresora, bytes: Array.from(bytes), documento })
}

export const listarImpresoras = () => invoke<string[]>('impresoras_listar')

/** Preview dialog state (mounted once in the session layout). */
export const useVistaPrevia = create<{ vista: { texto: string; ancho: number } | null }>()(() => ({
  vista: null,
}))
export const mostrarVistaPrevia = (vista: { texto: string; ancho: number }) =>
  useVistaPrevia.setState({ vista })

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
