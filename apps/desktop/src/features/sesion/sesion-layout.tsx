import { APP_NAME, ROL_LABEL } from '@kiosco/shared'
import { useQuery } from '@tanstack/react-query'
import { Lock } from 'lucide-react'
import { Navigate, Outlet } from 'react-router'
import { ThemeToggle } from '@/components/theme-toggle'
import { Button } from '@/components/ui/button'
import { db } from '@/db/client'
import { CONFIG_DEFAULTS, leerConfig } from '@/db/repos/config'
import { AutorizacionEncargadoDialog } from '@/features/autorizacion/autorizacion'
import { useAutobloqueo } from '@/hooks/use-autobloqueo'
import { useSesion } from '@/stores/sesion'

/** Logged-in shell: header, Ctrl+L / inactivity lock and the authorization dialog. */
export function SesionLayout() {
  const { terminal, perfil, bloquear } = useSesion()
  const config = useQuery({ queryKey: ['config'], queryFn: () => leerConfig(db) })
  useAutobloqueo(config.data?.autobloqueo_min ?? CONFIG_DEFAULTS.autobloqueo_min.valor, bloquear)

  if (!terminal || !perfil) return <Navigate to="/login" replace />

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between gap-4 border-b px-6 py-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-lg font-semibold">{APP_NAME}</h1>
          <span className="text-sm text-muted-foreground">{terminal.nombre}</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm">
            {perfil.nombre} <span className="text-muted-foreground">· {ROL_LABEL[perfil.rol]}</span>
          </span>
          <Button variant="outline" size="sm" onClick={bloquear} title="Bloquear (Ctrl+L)">
            <Lock /> Bloquear
            <kbd className="ml-1 rounded border px-1 font-mono text-[10px] text-muted-foreground">
              Ctrl+L
            </kbd>
          </Button>
          <ThemeToggle />
        </div>
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
      <AutorizacionEncargadoDialog />
    </div>
  )
}
