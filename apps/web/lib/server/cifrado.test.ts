import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { cifrar, claveDeEnv, descifrar } from './cifrado'

const clave = randomBytes(32)

describe('cifrado', () => {
  it('ida y vuelta, con IV distinto cada vez', () => {
    const a = cifrar('JBSWY3DPEHPK3PXP', clave, 'perfil-1')
    expect(a).not.toContain('JBSWY3DPEHPK3PXP')
    expect(cifrar('JBSWY3DPEHPK3PXP', clave, 'perfil-1')).not.toBe(a)
    expect(descifrar(a, clave, 'perfil-1')).toBe('JBSWY3DPEHPK3PXP')
  })

  it('no descifra con otro contexto, otra clave o datos alterados', () => {
    const a = cifrar('secreto', clave, 'perfil-1')
    expect(() => descifrar(a, clave, 'perfil-2')).toThrow()
    expect(() => descifrar(a, randomBytes(32), 'perfil-1')).toThrow()
    const partes = a.split('.')
    partes[3] = Buffer.from('otro').toString('base64url')
    expect(() => descifrar(partes.join('.'), clave, 'perfil-1')).toThrow()
  })

  it('exige una clave de 32 bytes', () => {
    expect(() => claveDeEnv(undefined)).toThrow(/ENCRYPTION_KEY/)
    expect(() => claveDeEnv(randomBytes(16).toString('base64'))).toThrow()
    expect(claveDeEnv(clave.toString('base64'))).toHaveLength(32)
  })
})
