import { useQuery } from '@tanstack/react-query'
import { TriangleAlert } from 'lucide-react'
import { Navigate, Outlet, useLocation } from 'react-router'
import { dbInfo, db } from '@/db/client'
import { cajaLocal } from '@/db/repos/comercio'
import { auditarCarritoHuerfano } from '@/db/repos/ventas'
import { useSincronizacion } from '@/sync/use-sincronizacion'
import { useCarrito } from '@/stores/carrito'
import { useSesion } from '@/stores/sesion'

const isTauri = '__TAURI_INTERNALS__' in window

/**
 * Root gate: the DB must be open and migrated; with no linked caja the app goes to
 * "Vincular esta PC" (the local wizard only in development), otherwise to the login.
 */
export function Arranque() {
  const caja = useSesion((s) => s.caja)
  const { pathname } = useLocation()
  const arranque = useQuery({
    queryKey: ['arranque'],
    queryFn: async () => {
      if (!isTauri)
        throw new Error('La app tiene que ejecutarse dentro de Tauri (pnpm dev:desktop).')
      await dbInfo()
      // Set before resolving, so the first successful render already sees it.
      const caja = await cajaLocal(db)
      useSesion.getState().setCaja(caja)
      // A cart snapshot left by a crash / killed app is audited now, before anyone logs in.
      if (caja) {
        useCarrito.setState({
          recuperable: await auditarCarritoHuerfano(db, { cajaId: caja.id, sedeId: caja.sede.id }),
        })
      }
      return true
    },
    staleTime: Infinity,
    retry: false,
  })

  // Background sync from the moment the caja is known (login screen included).
  useSincronizacion(arranque.isSuccess ? caja : null)

  if (arranque.isPending) return null
  if (arranque.isError) return <ErrorArranque error={String(arranque.error)} />

  // No linked caja: "Vincular esta PC" (or, in development, the local wizard).
  const primerArranque = pathname === '/vincular' || (import.meta.env.DEV && pathname === '/setup')
  if (!caja && !primerArranque) return <Navigate to="/vincular" replace />
  if (caja && (pathname === '/' || pathname === '/setup' || pathname === '/vincular')) {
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
