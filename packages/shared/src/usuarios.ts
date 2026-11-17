/**
 * User management rules (local PIN users). Pure: the repository applies them with the
 * current DB state and records each change in eventos_seguridad.
 */
import { z } from 'zod'
import { PIN_LARGO, validarFormatoPin } from './pin'
import { ROLES, ROLES_TODAS_LAS_SEDES, type Rol } from './roles'

const nombreUsuario = z.string().trim().min(1, 'Ingresá un nombre').max(60)

interface ConPin {
  pin: string
  pinConfirmacion: string
}

/** PIN + confirmation, validated with the rules of the given role. */
function refinarPin(v: ConPin, rol: Rol, ctx: z.RefinementCtx) {
  const error = validarFormatoPin(rol, v.pin)
  if (error) ctx.addIssue({ code: 'custom', path: ['pin'], message: error })
  else if (v.pin !== v.pinConfirmacion) {
    ctx.addIssue({ code: 'custom', path: ['pinConfirmacion'], message: 'Los PIN no coinciden' })
  }
}

/** Sedes assigned to the user (ignored for admin/dueño, who access all of them). */
const sedes = z.array(z.string().min(1)).default([])

/** Encargado and cajero need at least one sede; admin and dueño don't use the list. */
function refinarSedes(v: { rol: Rol; sedes: string[] }, ctx: z.RefinementCtx) {
  if (!ROLES_TODAS_LAS_SEDES.includes(v.rol) && v.sedes.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['sedes'], message: 'Asigná al menos una sede' })
  }
}

export const usuarioAltaSchema = z
  .object({
    nombre: nombreUsuario,
    rol: z.enum(ROLES),
    sedes,
    pin: z.string(),
    pinConfirmacion: z.string(),
  })
  .superRefine((v, ctx) => {
    refinarPin(v, v.rol, ctx)
    refinarSedes(v, ctx)
  })
export type UsuarioAltaInput = z.input<typeof usuarioAltaSchema>

export const usuarioEdicionSchema = z
  .object({ nombre: nombreUsuario, rol: z.enum(ROLES), sedes })
  .superRefine(refinarSedes)
export type UsuarioEdicionInput = z.input<typeof usuarioEdicionSchema>

export const pinResetSchema = (rol: Rol) =>
  z
    .object({ pin: z.string(), pinConfirmacion: z.string() })
    .superRefine((v, ctx) => refinarPin(v, rol, ctx))
export type PinResetInput = ConPin

/**
 * A role with a longer minimum PIN (cajero 4 → encargado 6) can't keep the old PIN:
 * we can't know its length from the hash, so the change must come with a new PIN.
 */
export function cambioRolRequierePin(anterior: Rol, nuevo: Rol): boolean {
  return PIN_LARGO[nuevo].min > PIN_LARGO[anterior].min
}

export interface UsuarioEstado {
  id: string
  rol: Rol
  activo: boolean
}

/**
 * Returns an error (Spanish) if the change is not allowed:
 *  - nobody can deactivate themselves;
 *  - the last active admin can't be deactivated or lose the admin role.
 */
export function validarCambioUsuario(
  actorId: string,
  actual: UsuarioEstado,
  cambio: { rol?: Rol; activo?: boolean },
  adminsActivos: number,
): string | null {
  if (cambio.activo === false && actual.id === actorId) {
    return 'No podés desactivar tu propio usuario'
  }
  const dejaDeSerAdmin =
    actual.activo &&
    actual.rol === 'admin' &&
    (cambio.activo === false || (cambio.rol !== undefined && cambio.rol !== 'admin'))
  if (dejaDeSerAdmin && adminsActivos <= 1) {
    return 'Tiene que quedar al menos un administrador activo'
  }
  return null
}

/**
 * Who can manage whom: only an admin creates, edits or deactivates admins (or gives the
 * admin role). The dueño manages everyone else. Returns an error (Spanish) or null.
 */
export function validarGestionSobreUsuario(
  actorRol: Rol,
  objetivoRolActual: Rol | null,
  rolNuevo: Rol | null,
): string | null {
  if (actorRol === 'admin') return null
  if (objetivoRolActual === 'admin' || rolNuevo === 'admin') {
    return 'Solo un administrador puede gestionar administradores'
  }
  return null
}

/** Sedes stored for a role: admin/dueño keep none (they access every sede). */
export const sedesParaRol = (rol: Rol, sedesElegidas: readonly string[]): string[] =>
  ROLES_TODAS_LAS_SEDES.includes(rol) ? [] : [...new Set(sedesElegidas)].sort()
