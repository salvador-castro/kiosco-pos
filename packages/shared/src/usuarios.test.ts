import { describe, expect, it } from 'vitest'
import {
  cambioRolRequierePin,
  pinResetSchema,
  usuarioAltaSchema,
  validarCambioUsuario,
  type UsuarioEstado,
} from './usuarios'

const admin: UsuarioEstado = { id: 'a1', rol: 'admin', activo: true }
const cajero: UsuarioEstado = { id: 'c1', rol: 'cajero', activo: true }

describe('usuarioAltaSchema', () => {
  const errores = (input: unknown) =>
    usuarioAltaSchema.safeParse(input).error?.issues.map((i) => [i.path.join('.'), i.message])

  it('el largo del PIN depende del rol', () => {
    const cajeroOk = { nombre: 'Ana', rol: 'cajero', pin: '4826', pinConfirmacion: '4826' }
    expect(errores(cajeroOk)).toBeUndefined()
    expect(errores({ ...cajeroOk, rol: 'encargado' })).toEqual([
      ['pin', 'El PIN debe tener entre 6 y 8 dígitos'],
    ])
  })

  it('sin secuencias, y la confirmación tiene que coincidir', () => {
    const base = { nombre: 'Ana', rol: 'cajero' }
    expect(errores({ ...base, pin: '1234', pinConfirmacion: '1234' })?.[0]?.[0]).toBe('pin')
    expect(errores({ ...base, pin: '4826', pinConfirmacion: '4827' })).toEqual([
      ['pinConfirmacion', 'Los PIN no coinciden'],
    ])
  })

  it('pinResetSchema usa el rol del usuario', () => {
    expect(
      pinResetSchema('cajero').safeParse({ pin: '4826', pinConfirmacion: '4826' }).success,
    ).toBe(true)
    expect(
      pinResetSchema('admin').safeParse({ pin: '4826', pinConfirmacion: '4826' }).success,
    ).toBe(false)
  })
})

describe('validarCambioUsuario', () => {
  it('nadie puede desactivarse a sí mismo', () => {
    expect(validarCambioUsuario('c1', cajero, { activo: false }, 1)).toMatch(/propio/)
    expect(validarCambioUsuario('a1', cajero, { activo: false }, 1)).toBeNull()
  })

  it('el último admin activo no se puede desactivar ni degradar', () => {
    expect(validarCambioUsuario('x', admin, { activo: false }, 1)).toMatch(/al menos un/)
    expect(validarCambioUsuario('a1', admin, { rol: 'encargado' }, 1)).toMatch(/al menos un/)
    expect(validarCambioUsuario('x', admin, { activo: false }, 2)).toBeNull()
    expect(validarCambioUsuario('a1', admin, { rol: 'admin' }, 1)).toBeNull()
  })

  it('cambios de rol que suben el largo mínimo del PIN exigen PIN nuevo', () => {
    expect(cambioRolRequierePin('cajero', 'encargado')).toBe(true)
    expect(cambioRolRequierePin('cajero', 'admin')).toBe(true)
    expect(cambioRolRequierePin('encargado', 'admin')).toBe(false)
    expect(cambioRolRequierePin('admin', 'cajero')).toBe(false)
  })
})
