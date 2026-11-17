import { CARRITO_VACIO, type Carrito } from '@kiosco/shared'
import { create } from 'zustand'
import { db } from '@/db/client'
import type { PerfilSesion } from '@/db/repos/login'
import {
  guardarCarrito,
  registrarVentaCancelada,
  type CarritoRecuperable,
  type MotivoCancelacion,
} from '@/db/repos/ventas'
import { useSesion } from './sesion'

interface CarritoState {
  carrito: Carrito
  /** Who is building this cart (survives a Ctrl+L lock). */
  duenioId: string | null
  seleccionId: string | null
  /** Cart audited at startup after a crash, offered for recovery. */
  recuperable: CarritoRecuperable | null
}

export const useCarrito = create<CarritoState>()(() => ({
  carrito: CARRITO_VACIO,
  duenioId: null,
  seleccionId: null,
  recuperable: null,
}))

/** This PC's caja and sede (the cart always belongs to it). */
function ubicacion(): { cajaId: string; sedeId: string } {
  const c = useSesion.getState().caja
  if (!c) throw new Error('Sin caja vinculada')
  return { cajaId: c.id, sedeId: c.sede.id }
}

/**
 * Every cart change goes through here: updates the store and rewrites the SQLite snapshot
 * (anti-fraud: closing the app with a built cart is audited on the next start).
 */
export async function actualizarCarrito(
  carrito: Carrito,
  seleccionId: string | null = useCarrito.getState().seleccionId,
) {
  const perfil = useSesion.getState().perfil
  if (!perfil) throw new Error('Sin sesión')
  const duenioId = useCarrito.getState().duenioId ?? perfil.id
  const seleccion = carrito.items.some((i) => i.id === seleccionId)
    ? seleccionId
    : (carrito.items.at(-1)?.id ?? null)
  useCarrito.setState({
    carrito,
    duenioId: carrito.items.length ? duenioId : null,
    seleccionId: seleccion,
  })
  await guardarCarrito(db, { perfilId: duenioId, ...ubicacion() }, carrito)
}

/** After a sale (the repository already cleared the snapshot). */
export function vaciarCarrito() {
  useCarrito.setState({ carrito: CARRITO_VACIO, duenioId: null, seleccionId: null })
}

/** Esc / app close: audited as `venta_cancelada` under the cart's owner. */
export async function cancelarCarrito(motivo: MotivoCancelacion, extra = {}) {
  const { carrito, duenioId } = useCarrito.getState()
  if (carrito.items.length === 0 || !duenioId) return vaciarCarrito()
  await registrarVentaCancelada(db, { perfilId: duenioId, ...ubicacion() }, carrito, motivo, extra)
  vaciarCarrito()
}

/**
 * Login after a lock: the same user keeps the cart; anyone else cancels it (audited with
 * motivo "cambio de usuario") so every sale is charged by who built it.
 */
export async function alIniciarSesion(perfil: PerfilSesion) {
  const { carrito, duenioId } = useCarrito.getState()
  if (carrito.items.length > 0 && duenioId && duenioId !== perfil.id) {
    await cancelarCarrito('cambio de usuario', { nuevo_usuario_id: perfil.id })
  }
}
