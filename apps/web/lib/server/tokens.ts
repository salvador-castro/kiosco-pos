import { createHash, randomBytes } from 'node:crypto'

/** Panel session cookie (httpOnly, Secure, SameSite=Lax). */
export const COOKIE_SESION = 'kiosco_sesion'

/** Opaque bearer secret: 32 random bytes, base64url (43 chars). */
export function nuevoToken(): string {
  return randomBytes(32).toString('base64url')
}

/** Tokens are stored only as their SHA-256 (hex): a DB leak doesn't expose live sessions. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}
