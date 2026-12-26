import { hash, verify } from '@node-rs/argon2'
import { PASSWORD_MAX, PASSWORD_MIN, validarPassword } from '@kiosco/shared'
import bcrypt from 'bcryptjs'

// Defaults of @node-rs/argon2: argon2id, m=19 MiB, t=2, p=1 (OWASP recommendation).

export { PASSWORD_MAX, PASSWORD_MIN, validarPassword }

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
