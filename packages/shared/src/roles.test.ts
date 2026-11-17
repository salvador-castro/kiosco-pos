import { describe, expect, it } from 'vitest'
import { can, permisosDe } from './roles'

describe('can', () => {
  it('cajero puede vender y abrir caja, pero no anular ni cambiar precios', () => {
    const cajero = { rol: 'cajero' as const }
    expect(can(cajero, 'venta.cobrar')).toBe(true)
    expect(can(cajero, 'caja.abrir_cerrar')).toBe(true)
    expect(can(cajero, 'venta.anular')).toBe(false)
    expect(can(cajero, 'caja.modificar_precio')).toBe(false)
  })

  it('encargado no ve costos ni gestiona usuarios', () => {
    const encargado = { rol: 'encargado' as const }
    expect(can(encargado, 'venta.anular')).toBe(true)
    expect(can(encargado, 'reportes.ver')).toBe(true)
    expect(can(encargado, 'reportes.ver_costos')).toBe(false)
    expect(can(encargado, 'usuarios.gestionar')).toBe(false)
    expect(can(encargado, 'precios.actualizacion_masiva')).toBe(false)
  })

  it('admin tiene todos los permisos', () => {
    expect(permisosDe('admin')).toHaveLength(13)
  })

  it('usuario inactivo o ausente no tiene permisos', () => {
    expect(can({ rol: 'admin', activo: false }, 'venta.cobrar')).toBe(false)
    expect(can(null, 'venta.cobrar')).toBe(false)
  })
})
