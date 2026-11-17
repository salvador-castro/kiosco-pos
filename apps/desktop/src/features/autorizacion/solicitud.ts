import { create } from 'zustand'
import type { PerfilSesion } from '@/db/repos/login'

interface Solicitud {
  motivo: string
  resolver(perfil: PerfilSesion | null): void
}

export const useSolicitud = create<{ solicitud: Solicitud | null }>()(() => ({ solicitud: null }))

/**
 * Asks for an encargado/admin PIN. Resolves with the authorizing perfil (its id goes to
 * `autorizado_por`) or null if cancelled. Shares the terminal PIN lock with the login.
 */
export function solicitarAutorizacion(motivo: string): Promise<PerfilSesion | null> {
  useSolicitud.getState().solicitud?.resolver(null)
  return new Promise((resolve) => {
    useSolicitud.setState({
      solicitud: {
        motivo,
        resolver: (perfil) => {
          useSolicitud.setState({ solicitud: null })
          resolve(perfil)
        },
      },
    })
  })
}
