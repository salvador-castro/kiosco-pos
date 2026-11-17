/**
 * User management rules (local PIN users). Pure: the repository applies them with the
 * current DB state and records each change in eventos_seguridad.
 */
import { z } from 'zod'
import { PIN_LARGO, validarFormatoPin } from './pin'
import { ROLES, type Rol } from './roles'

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

export const usuarioAltaSchema = z
  .object({
    nombre: nombreUsuario,
    rol: z.enum(ROLES),
    pin: z.string(),
    pinConfirmacion: z.string(),
  })
  .superRefine((v, ctx) => refinarPin(v, v.rol, ctx))
export type UsuarioAltaInput = z.input<typeof usuarioAltaSchema>

export const usuarioEdicionSchema = z.object({ nombre: nombreUsuario, rol: z.enum(ROLES) })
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
