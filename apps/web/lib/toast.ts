import { toast } from 'react-toastify'
import { mensajeDeError } from './cliente'

/** Success toast for a completed action (create, save, delete, …). */
export function avisarExito(mensaje: string) {
  toast.success(mensaje)
}

/**
 * Error toast with a message a cashier/manager/owner can understand. Pass a caught error
 * (server message or zod issue, via mensajeDeError) or a ready-made string (client validation).
 */
export function avisarError(e: unknown) {
  toast.error(typeof e === 'string' ? e : mensajeDeError(e))
}

/** Neutral info toast. With `persistente`, it stays until dismissed (for guidance to read). */
export function avisar(mensaje: string, opciones?: { persistente?: boolean }) {
  toast.info(mensaje, opciones?.persistente ? { autoClose: false } : undefined)
}
