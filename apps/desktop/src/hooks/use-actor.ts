import type { Permiso } from '@kiosco/shared'
import { can } from '@kiosco/shared'
import type { Actor } from '@/db/repos/comun'
import { useSesion } from '@/stores/sesion'

/** The logged-in perfil on this PC's caja. Only usable inside the session layout. */
export function useActor(): Actor {
  const { perfil, caja } = useSesion()
  if (!perfil || !caja) throw new Error('useActor fuera de una sesión')
  return { perfilId: perfil.id, cajaId: caja.id, sedeId: caja.sede.id }
}

export function usePuede(permiso: Permiso): boolean {
  const perfil = useSesion((s) => s.perfil)
  return can(perfil, permiso)
}
