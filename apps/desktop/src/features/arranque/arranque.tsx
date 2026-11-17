import { useQuery } from '@tanstack/react-query'
import { TriangleAlert } from 'lucide-react'
import { Navigate, Outlet, useLocation } from 'react-router'
import { dbInfo, db } from '@/db/client'
import { terminalLocal } from '@/db/repos/comercio'
import { auditarCarritoHuerfano } from '@/db/repos/ventas'
import { useCarrito } from '@/stores/carrito'
import { useSesion } from '@/stores/sesion'

const isTauri = '__TAURI_INTERNALS__' in window

/**
 * Root gate: the DB must be open and migrated; with no terminal row the app goes to the
 * first-run wizard, otherwise to the login.
 */
export function Arranque() {
  const terminal = useSesion((s) => s.terminal)
  const { pathname } = useLocation()
  const arranque = useQuery({
    queryKey: ['arranque'],
    queryFn: async () => {
      if (!isTauri)
        throw new Error('La app tiene que ejecutarse dentro de Tauri (pnpm dev:desktop).')
      await dbInfo()
      // Set before resolving, so the first successful render already sees it.
      const terminal = await terminalLocal(db)
      useSesion.getState().setTerminal(terminal)
      // A cart snapshot left by a crash / killed app is audited now, before anyone logs in.
      if (terminal) {
        useCarrito.setState({ recuperable: await auditarCarritoHuerfano(db, terminal.id) })
      }
      return true
    },
    staleTime: Infinity,
    retry: false,
  })

  if (arranque.isPending) return null
  if (arranque.isError) return <ErrorArranque error={String(arranque.error)} />

  if (!terminal && pathname !== '/setup') return <Navigate to="/setup" replace />
  if (terminal && (pathname === '/' || pathname === '/setup')) {
    return <Navigate to="/login" replace />
  }
  return <Outlet />
}

function ErrorArranque({ error }: { error: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="max-w-lg space-y-3 text-center" role="alert">
        <TriangleAlert className="mx-auto size-10 text-destructive" />
        <h1 className="text-lg font-semibold">No se pudo abrir la base de datos local</h1>
        <p className="font-mono text-sm break-words text-muted-foreground">{error}</p>
        <p className="text-sm text-muted-foreground">
          Si el error menciona una copia de seguridad, no borres esa carpeta: tiene los datos
          previos a la actualización.
        </p>
      </div>
    </div>
  )
}
