import type { Permiso } from '@kiosco/shared'
import { can } from '@kiosco/shared'
import type { Actor } from '@/db/repos/comun'
import { useSesion } from '@/stores/sesion'

/** The logged-in perfil on this terminal. Only usable inside the session layout. */
export function useActor(): Actor {
  const { perfil, terminal } = useSesion()
  if (!perfil || !terminal) throw new Error('useActor fuera de una sesión')
  return { perfilId: perfil.id, terminalId: terminal.id }
}

export function usePuede(permiso: Permiso): boolean {
  const perfil = useSesion((s) => s.perfil)
  return can(perfil, permiso)
}
