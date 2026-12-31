/**
 * Shared helpers for the end-to-end suite. Everything here is LOCAL ONLY: `exigirLocal()`
 * refuses to run against anything but a localhost database, and the suite logs in through the
 * real UI (email + password + TOTP) using the fixed dev secret the seed plants.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { Secret, TOTP } from 'otpauth'
import { DEV_ADMIN_EMAIL, DEV_CLAVE, DEV_TOTP_SECRET } from '../scripts/dev-constants'
import { conectar } from '../scripts/lib/db'

/** Loads .env.development.local into process.env (keys already set win). No dotenv dependency. */
export function cargarEnvLocal() {
  const archivo = join(process.cwd(), '.env.development.local')
  if (!existsSync(archivo)) return
  for (const linea of readFileSync(archivo, 'utf8').split('\n')) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(linea)
    if (!m) continue
    const clave = m[1]!
    if (process.env[clave] === undefined) {
      process.env[clave] = (m[2] ?? '').replace(/^["']|["']$/g, '')
    }
  }
}
cargarEnvLocal()

/** Hard guard: the e2e suite never touches a non-local database. */
export function exigirLocal() {
  const url = process.env.DATABASE_URL
  const host = url ? new URL(url).hostname : ''
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error(
      `Los e2e solo corren contra una base local. Host: ${host || '(sin DATABASE_URL)'}`,
    )
  }
}

/** The current 6-digit TOTP for the dev panel users (same fixed secret for all of them). */
export function codigoTotp(secreto: string = DEV_TOTP_SECRET): string {
  return new TOTP({
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(secreto),
  }).generate()
}

export const ADMIN = { email: DEV_ADMIN_EMAIL, password: DEV_CLAVE }

/** Logs in through the UI (email + password + TOTP) a user that already enrolled MFA. */
export async function login(page: Page, email: string, password: string) {
  await page.goto('/login')
  await page.fill('#email', email)
  await page.fill('#password', password)
  await page.getByRole('button', { name: /Ingresar/ }).click()
  await page.locator('#codigo').waitFor({ state: 'visible' })
  await page.fill('#codigo', codigoTotp())
  await page.getByRole('button', { name: /Verificar/ }).click()
  // Lands on Inicio ("/") once the full session is set.
  await page.waitForURL((u) => u.pathname === '/', { timeout: 15000 })
}

/** Runs a query against the local DB and always closes the connection. */
export async function conDb<T>(
  fn: (db: ReturnType<typeof conectar>['db']) => Promise<T>,
): Promise<T> {
  exigirLocal()
  const { db, cliente } = conectar()
  try {
    return await fn(db)
  } finally {
    await cliente.end()
  }
}

/** Convenience re-export so specs import everything from here. */
export { expect }
