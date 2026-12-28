import { APP_NAME, can, ROL_LABEL, type Permiso } from '@kiosco/shared'
import { useQuery } from '@tanstack/react-query'
import {
  Building2,
  CloudAlert,
  FileText,
  ChartColumn,
  Lock,
  Package,
  ReceiptText,
  Settings,
  ShoppingCart,
  Store,
  Tags,
  Truck,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { Navigate, NavLink, Outlet } from 'react-router'
import { ThemeToggle } from '@/components/theme-toggle'
import { Button } from '@/components/ui/button'
import { VersionApp } from '@/components/version-app'
import { db } from '@/db/client'
import { CONFIG_DEFAULTS, leerConfig } from '@/db/repos/config'
import { AutorizacionEncargadoDialog } from '@/features/autorizacion/autorizacion'
import { AvisoActualizacion } from '@/features/sync/aviso-actualizacion'
import { FacturasPendientes } from '@/features/sync/facturas-pendientes'
import { useAutobloqueo } from '@/hooks/use-autobloqueo'
import { VistaPreviaDialog } from '@/impresion/vista-previa'
import { cn } from '@/lib/utils'
import { useSesion } from '@/stores/sesion'

interface ItemMenu {
  to: string
  label: string
  icono: LucideIcon
  permiso?: Permiso
}

const MENU: ItemMenu[] = [
  { to: '/caja', label: 'Caja', icono: ShoppingCart },
  { to: '/vales', label: 'Vales', icono: ReceiptText },
  { to: '/facturas', label: 'Facturas', icono: FileText, permiso: 'facturas.ver' },
  { to: '/productos', label: 'Productos', icono: Package, permiso: 'catalogo.abm' },
  { to: '/envios', label: 'Envíos', icono: Truck, permiso: 'envios.recibir' },
  { to: '/categorias', label: 'Categorías', icono: Tags, permiso: 'catalogo.abm' },
  { to: '/proveedores', label: 'Proveedores', icono: Building2, permiso: 'catalogo.abm' },
  { to: '/sedes', label: 'Sedes y cajas', icono: Store, permiso: 'sedes.gestionar' },
  { to: '/reportes', label: 'Reportes', icono: ChartColumn, permiso: 'reportes.ver' },
  { to: '/usuarios', label: 'Usuarios', icono: Users, permiso: 'usuarios.gestionar' },
  { to: '/ajustes', label: 'Ajustes', icono: Settings, permiso: 'ajustes.impresora' },
  { to: '/sync/errores', label: 'Sincronización', icono: CloudAlert, permiso: 'sistema.sync' },
]

/** Logged-in shell: header, side menu, Ctrl+L / inactivity lock and the authorization dialog. */
export function SesionLayout() {
  const { caja, perfil, bloquear } = useSesion()
  const config = useQuery({ queryKey: ['config'], queryFn: () => leerConfig(db) })
  useAutobloqueo(config.data?.autobloqueo_min ?? CONFIG_DEFAULTS.autobloqueo_min.valor, bloquear)

  if (!caja || !perfil) return <Navigate to="/login" replace />
  const items = MENU.filter((i) => !i.permiso || can(perfil, i.permiso))

  return (
    <div className="flex h-screen flex-col">
      <header className="flex shrink-0 items-center justify-between gap-4 border-b px-4 py-2.5">
        <div className="flex items-baseline gap-3">
          <h1 className="text-lg font-semibold">{APP_NAME}</h1>
          <VersionApp />
          <span className="text-sm text-muted-foreground">
            {caja.sede.nombre} · {caja.nombre}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <FacturasPendientes />
          <AvisoActualizacion />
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
      <div className="flex min-h-0 flex-1">
        {items.length > 1 && (
          <nav className="flex w-48 shrink-0 flex-col gap-1 border-r p-2" aria-label="Secciones">
            {items.map(({ to, label, icono: Icono }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors hover:bg-accent',
                    isActive && 'bg-accent font-medium',
                  )
                }
              >
                <Icono className="size-4" /> {label}
              </NavLink>
            ))}
          </nav>
        )}
        <main className="min-w-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>
      <AutorizacionEncargadoDialog />
      <VistaPreviaDialog />
    </div>
  )
}
