import { describe, expect, it } from 'vitest'
import {
  accedeASede,
  can,
  PERMISOS,
  permisosDe,
  rolAlcanza,
  ROLES,
  type Permiso,
  type Rol,
} from './roles'

/**
 * The whole matrix (PROJECT_SPEC §4), written out on purpose: a permission change has to
 * be a conscious edit here too.
 */
const MATRIZ: Record<Permiso, Record<Rol, boolean>> = {
  'venta.cobrar': { admin: true, duenio: true, encargado: true, cajero: true },
  'caja.abrir_cerrar': { admin: true, duenio: true, encargado: true, cajero: true },
  'facturas.ver': { admin: true, duenio: true, encargado: false, cajero: false },
  'venta.anular': { admin: true, duenio: true, encargado: true, cajero: false },
  'caja.modificar_precio': { admin: true, duenio: true, encargado: true, cajero: false },
  'turno.cierre_forzado': { admin: true, duenio: true, encargado: true, cajero: false },
  'catalogo.abm': { admin: true, duenio: true, encargado: true, cajero: false },
  'productos.valores_sede': { admin: true, duenio: true, encargado: true, cajero: false },
  'productos.precio': { admin: true, duenio: true, encargado: true, cajero: false },
  'productos.precio_general': { admin: true, duenio: true, encargado: false, cajero: false },
  'productos.revisar': { admin: true, duenio: true, encargado: false, cajero: false },
  'productos.eliminar': { admin: true, duenio: true, encargado: false, cajero: false },
  'stock.gestionar': { admin: true, duenio: true, encargado: true, cajero: false },
  'compras.gestionar': { admin: true, duenio: true, encargado: false, cajero: false },
  'envios.gestionar': { admin: true, duenio: true, encargado: false, cajero: false },
  'envios.recibir': { admin: true, duenio: true, encargado: true, cajero: false },
  'precios.actualizacion_masiva': { admin: true, duenio: true, encargado: false, cajero: false },
  'usuarios.gestionar': { admin: true, duenio: true, encargado: false, cajero: false },
  'sedes.gestionar': { admin: true, duenio: true, encargado: false, cajero: false },
  'caja.vincular': { admin: true, duenio: true, encargado: false, cajero: false },
  'ajustes.caja': { admin: true, duenio: true, encargado: false, cajero: false },
  'ajustes.impresora': { admin: true, duenio: true, encargado: false, cajero: false },
  'ajustes.avanzados': { admin: true, duenio: false, encargado: false, cajero: false },
  'arca.configurar': { admin: true, duenio: false, encargado: false, cajero: false },
  'reportes.ver': { admin: true, duenio: true, encargado: false, cajero: false },
  'reportes.ver_costos': { admin: true, duenio: true, encargado: false, cajero: false },
  'reportes.cierre_propio': { admin: true, duenio: true, encargado: true, cajero: true },
  'panel.acceso': { admin: true, duenio: true, encargado: false, cajero: false },
  'sistema.sync': { admin: true, duenio: true, encargado: true, cajero: false },
}

describe('matriz de permisos', () => {
  it('cubre exactamente los permisos definidos', () => {
    expect(Object.keys(MATRIZ).sort()).toEqual(Object.keys(PERMISOS).sort())
  })

  it.each(Object.entries(MATRIZ).flatMap(([p, roles]) => ROLES.map((r) => [p, r, roles[r]])))(
    '%s · %s → %s',
    (permiso, rol, esperado) => {
      expect(can({ rol: rol as Rol }, permiso as Permiso)).toBe(esperado)
    },
  )

  it('admin tiene todos; el dueño todo menos lo técnico', () => {
    expect(permisosDe('admin')).toHaveLength(Object.keys(PERMISOS).length)
    expect(
      (Object.keys(PERMISOS) as Permiso[]).filter((p) => !can({ rol: 'duenio' }, p)).sort(),
    ).toEqual(['ajustes.avanzados', 'arca.configurar'])
  })

  it('el encargado cambia el precio de venta pero no el costo ni el precio por sede', () => {
    const enc = { rol: 'encargado' as const }
    expect(can(enc, 'catalogo.abm')).toBe(true)
    expect(can(enc, 'productos.valores_sede')).toBe(true)
    expect(can(enc, 'productos.precio')).toBe(true)
    expect(can(enc, 'productos.precio_general')).toBe(false)
  })

  it('usuario inactivo o ausente no tiene permisos', () => {
    expect(can({ rol: 'admin', activo: false }, 'venta.cobrar')).toBe(false)
    expect(can(null, 'venta.cobrar')).toBe(false)
  })
})

describe('rolAlcanza', () => {
  it('cada rol alcanza el suyo y los de abajo, nunca uno de arriba', () => {
    expect(rolAlcanza('admin', 'cajero')).toBe(true)
    expect(rolAlcanza('duenio', 'duenio')).toBe(true)
    expect(rolAlcanza('duenio', 'cajero')).toBe(true)
    expect(rolAlcanza('duenio', 'admin')).toBe(false)
    expect(rolAlcanza('cajero', 'encargado')).toBe(false)
  })
})

describe('accedeASede', () => {
  it('admin y dueño entran en todas; encargado y cajero solo en las asignadas', () => {
    expect(accedeASede({ rol: 'admin' }, 's2', [])).toBe(true)
    expect(accedeASede({ rol: 'duenio' }, 's2', [])).toBe(true)
    expect(accedeASede({ rol: 'encargado' }, 's2', ['s1'])).toBe(false)
    expect(accedeASede({ rol: 'cajero' }, 's1', ['s1'])).toBe(true)
    expect(accedeASede({ rol: 'cajero', activo: false }, 's1', ['s1'])).toBe(false)
  })
})
