import { can, type Permiso } from '@kiosco/shared'
import { Navigate } from 'react-router'
import { useSesion } from '@/stores/sesion'

/** Route guard: without the permission, back to the cash register. */
export function ConPermiso({ permiso, children }: { permiso: Permiso; children: React.ReactNode }) {
  const perfil = useSesion((s) => s.perfil)
  if (!can(perfil, permiso)) return <Navigate to="/caja" replace />
  return children
}
