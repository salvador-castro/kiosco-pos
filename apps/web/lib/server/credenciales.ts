import { hash, verify } from '@node-rs/argon2'
import bcrypt from 'bcryptjs'

// Defaults of @node-rs/argon2: argon2id, m=19 MiB, t=2, p=1 (OWASP recommendation).

export const PASSWORD_MIN = 12
export const PASSWORD_MAX = 128

/** Returns an error message, or null when the password is acceptable. */
export function validarPassword(password: string): string | null {
  if (password.length < PASSWORD_MIN)
    return `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres`
  if (password.length > PASSWORD_MAX)
    return `La contraseña puede tener hasta ${PASSWORD_MAX} caracteres`
  return null
}

export const hashPassword = (password: string) => hash(password)

export async function verificarPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password)
  } catch {
    return false
  }
}

/** bcrypt `$2b$`, cost 10: the caja verifies PINs offline with the Rust `bcrypt` crate. */
export const hashPin = (pin: string) => bcrypt.hash(pin, 10)
