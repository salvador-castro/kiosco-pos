/**
 * Roles: admin (technician: everything + ARCA and advanced settings), duenio
 * (owner: all business across every sede), encargado and cajero (limited to the sedes
 * assigned in perfil_sedes). `duenio` has no ñ on purpose (enums in Postgres/SQLite/JSON).
 */
export const ROLES = ['admin', 'duenio', 'encargado', 'cajero'] as const
export type Rol = (typeof ROLES)[number]

export const ROL_LABEL: Record<Rol, string> = {
  admin: 'Administrador',
  duenio: 'Dueño',
  encargado: 'Encargado',
  cajero: 'Cajero',
}

/** Roles that access every sede of the comercio (no perfil_sedes needed). */
export const ROLES_TODAS_LAS_SEDES: readonly Rol[] = ['admin', 'duenio']

const TODOS = ['admin', 'duenio', 'encargado', 'cajero'] as const
const GESTION = ['admin', 'duenio', 'encargado'] as const
const NEGOCIO = ['admin', 'duenio'] as const
const TECNICO = ['admin'] as const

/**
 * Permission matrix (PROJECT_SPEC §4). Enforced again in the API (apiRoute);
 * this is the single source of truth for the UI and server-side checks.
 * Sede scope (encargado/cajero only in their sedes) is checked separately with
 * `accedeASede`.
 */
export const PERMISOS = {
  // Caja
  'venta.cobrar': TODOS,
  'caja.abrir_cerrar': TODOS,
  /** See the list of issued invoices (reprint). Only admin and owner. */
  'facturas.ver': NEGOCIO,
  'venta.anular': GESTION,
  /** Change a price at the register (F9) and authorize F6 over the cap, drawer, withdrawals. */
  'caja.modificar_precio': GESTION,
  'turno.cierre_forzado': GESTION,
  // Catálogo
  /** Create products; edit descriptive data (name, codes, category, supplier, unit). */
  'catalogo.abm': GESTION,
  /** Per-sede values (enabled and own min stock). Encargado: only their sedes. */
  'productos.valores_sede': GESTION,
  /**
   * The product's general sale price (affects every sede without its own price). Encargado
   * included: they change the price but not the cost, the margin or the per-sede price.
   */
  'productos.precio': GESTION,
  /** General cost and margin, and the per-sede own price (affect the economics). */
  'productos.precio_general': NEGOCIO,
  /** Review products created by encargados (enable in other sedes, general price). */
  'productos.revisar': NEGOCIO,
  /** Delete a product (soft delete: hidden everywhere, synced to the cajas). */
  'productos.eliminar': NEGOCIO,
  /** Stock adjustments and shrinkage (mandatory reason). Encargado: only their sedes. */
  'stock.gestionar': GESTION,
  /** Purchases from suppliers (updates the product cost) and their split across sedes. */
  'compras.gestionar': NEGOCIO,
  /** Shipments to sedes (from a purchase or manual). */
  'envios.gestionar': NEGOCIO,
  /** Confirm received quantities: only then the stock enters the sede. */
  'envios.recibir': GESTION,
  'precios.actualizacion_masiva': NEGOCIO,
  // Administración
  'usuarios.gestionar': NEGOCIO,
  'sedes.gestionar': NEGOCIO,
  /** Link / replace the PC of a caja (Fase 1 local; F2.1 online with email + MFA). */
  'caja.vincular': NEGOCIO,
  /** Discount cap, negative stock, auto-lock, rounding, ticket footer, print mode. */
  'ajustes.caja': NEGOCIO,
  /** Pick the printer from the list, paper width, test print. */
  'ajustes.impresora': NEGOCIO,
  /** Code page, cash drawer, scale. */
  'ajustes.avanzados': TECNICO,
  'arca.configurar': TECNICO,
  // Reportes y panel
  'reportes.ver': NEGOCIO,
  'reportes.ver_costos': NEGOCIO,
  'reportes.cierre_propio': TODOS,
  'panel.acceso': NEGOCIO,
  // Sistema
  /** See the detail of sync errors (pending/rejected uploads and pull errors) on the caja. */
  'sistema.sync': GESTION,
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

/**
 * Role hierarchy: admin (0) > duenio (1) > encargado (2) > cajero (3), by position in ROLES.
 * `actor` reaches `objetivo` when it sits at the same level or above it — used so each panel
 * user manages and sees users of their own role or below, never one above them.
 */
export const rolAlcanza = (actor: Rol, objetivo: Rol): boolean =>
  ROLES.indexOf(actor) <= ROLES.indexOf(objetivo)

/** Admin and dueño access every sede; encargado and cajero only their assigned ones. */
export function accedeASede(
  user: UsuarioConRol | null | undefined,
  sedeId: string,
  sedesAsignadas: readonly string[],
): boolean {
  if (!user || user.activo === false) return false
  return ROLES_TODAS_LAS_SEDES.includes(user.rol) || sedesAsignadas.includes(sedeId)
}
