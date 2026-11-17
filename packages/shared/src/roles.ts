export const ROLES = ['admin', 'encargado', 'cajero'] as const
export type Rol = (typeof ROLES)[number]

export const ROL_LABEL: Record<Rol, string> = {
  admin: 'Administrador',
  encargado: 'Encargado',
  cajero: 'Cajero',
}

/**
 * Permission matrix (PROJECT_SPEC §4). Enforced again via RLS and in the Vercel API;
 * this is the single source of truth for the UI and server-side checks.
 */
export const PERMISOS = {
  'venta.cobrar': ['admin', 'encargado', 'cajero'],
  'venta.anular': ['admin', 'encargado'],
  'caja.modificar_precio': ['admin', 'encargado'],
  'caja.abrir_cerrar': ['admin', 'encargado', 'cajero'],
  'catalogo.abm': ['admin', 'encargado'],
  'stock.gestionar': ['admin', 'encargado'],
  'precios.actualizacion_masiva': ['admin'],
  'usuarios.gestionar': ['admin'],
  'arca.configurar': ['admin'],
  'ajustes.gestionar': ['admin'],
  'reportes.ver': ['admin', 'encargado'],
  'reportes.ver_costos': ['admin'],
  'reportes.cierre_propio': ['admin', 'encargado', 'cajero'],
} as const satisfies Record<string, readonly Rol[]>

export type Permiso = keyof typeof PERMISOS

export interface UsuarioConRol {
  rol: Rol
  activo?: boolean
}

export function can(user: UsuarioConRol | null | undefined, permiso: Permiso): boolean {
  if (!user || user.activo === false) return false
  return (PERMISOS[permiso] as readonly Rol[]).includes(user.rol)
}

export function permisosDe(rol: Rol): Permiso[] {
  return (Object.keys(PERMISOS) as Permiso[]).filter((p) =>
    (PERMISOS[p] as readonly Rol[]).includes(rol),
  )
}
