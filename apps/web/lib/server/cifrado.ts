import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { ApiError } from './auth'

/**
 * AES-256-GCM for secrets at rest (TOTP secrets now, ARCA keys in Fase 3).
 * Format: `v1.<iv>.<tag>.<ciphertext>` (base64url). `contexto` goes in as associated data:
 * a ciphertext copied to another row (another perfil, another CUIT) doesn't decrypt.
 */

export function claveDeEnv(valor = process.env.ENCRYPTION_KEY): Buffer {
  const clave = valor ? Buffer.from(valor, 'base64') : Buffer.alloc(0)
  if (clave.length !== 32) {
    // A server misconfiguration, not a bad request: surface it clearly instead of a 500.
    throw new ApiError(
      503,
      'sin_clave_cifrado',
      'El servidor no tiene configurada la clave de cifrado (ENCRYPTION_KEY, 32 bytes en base64). Avisá al administrador.',
    )
  }
  return clave
}

export function cifrar(texto: string, clave: Buffer, contexto: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', clave, iv)
  cipher.setAAD(Buffer.from(contexto))
  const datos = Buffer.concat([cipher.update(texto, 'utf8'), cipher.final()])
  return ['v1', iv, cipher.getAuthTag(), datos]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.')
}

export function descifrar(cifrado: string, clave: Buffer, contexto: string): string {
  const [version, iv, tag, datos] = cifrado.split('.')
  if (version !== 'v1' || !iv || !tag || datos === undefined)
    throw new Error('Formato de cifrado desconocido')
  const decipher = createDecipheriv('aes-256-gcm', clave, Buffer.from(iv, 'base64url'))
  decipher.setAAD(Buffer.from(contexto))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([
    decipher.update(Buffer.from(datos, 'base64url')),
    decipher.final(),
  ]).toString('utf8')
}
