/**
 * Glue between the routes and the invoicing service: the real ARCA client, the key from
 * the environment, and background runs that never break the request that triggered them.
 */
import { claveDeEnv } from '../cifrado'
import { db } from '../db'
import { clienteArca, procesarPendientes } from './facturacion'

const ultimaCorrida = new Map<string, number>()
const CADA_MS = 60_000

/**
 * Fire and forget: invoices what's due for the comercio. After a push with changes it runs
 * right away; from a pull (every few seconds per caja), at most once a minute.
 */
export function facturarEnFondo(comercioId: string, { forzar = false } = {}): void {
  const ahora = Date.now()
  if (!forzar && ahora - (ultimaCorrida.get(comercioId) ?? 0) < CADA_MS) return
  ultimaCorrida.set(comercioId, ahora)
  let clave: Buffer
  try {
    clave = claveDeEnv()
  } catch {
    return
  }
  void procesarPendientes(db(), clienteArca, clave, comercioId).catch((e: unknown) =>
    console.error('[arca] facturación en segundo plano', e),
  )
}
