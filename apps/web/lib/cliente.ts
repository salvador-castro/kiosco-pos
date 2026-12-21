/** Browser → own API (same origin, session cookie). Throws ErrorApi with the server message. */
export class ErrorApi extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message)
  }
}

const SIN_SESION = new Set(['no_autenticado', 'sesion_invalida', 'mfa_requerida'])

export const esSinSesion = (e: unknown) => e instanceof ErrorApi && SIN_SESION.has(e.code)

export async function api<T>(
  ruta: string,
  opciones: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(ruta, {
    method: opciones.method ?? (opciones.body === undefined ? 'GET' : 'POST'),
    headers: opciones.body === undefined ? undefined : { 'content-type': 'application/json' },
    body: opciones.body === undefined ? undefined : JSON.stringify(opciones.body),
    credentials: 'same-origin',
    cache: 'no-store',
  })
  const datos = (await res.json().catch(() => ({}))) as {
    error?: { code: string; message: string; details?: unknown }
  }
  if (!res.ok) {
    const e = datos.error
    throw new ErrorApi(
      res.status,
      e?.code ?? 'error',
      e?.message ?? 'Error de conexión',
      e?.details,
    )
  }
  return datos as T
}

/** First message of a zod issue list (400 validacion), or the error message. */
export function mensajeDeError(e: unknown): string {
  if (e instanceof ErrorApi && Array.isArray(e.details) && e.details[0]?.message) {
    return String(e.details[0].message)
  }
  return e instanceof Error ? e.message : 'Error inesperado'
}
