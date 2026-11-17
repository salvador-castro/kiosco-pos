import { ZodError } from 'zod'

/** User-facing message for any error thrown by a repository or a Tauri command. */
export function mensajeError(e: unknown): string {
  if (e instanceof ZodError) return e.issues[0]?.message ?? 'Datos inválidos'
  if (e instanceof Error) return e.message
  return String(e)
}
