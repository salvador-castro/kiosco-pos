'use client'

import { ROL_LABEL } from '@kiosco/shared'
import {
  BarChart3,
  Boxes,
  Building2,
  LayoutDashboard,
  type LucideIcon,
  LogOut,
  Menu,
  Package,
  ReceiptText,
  ShieldCheck,
  Store,
  Tags,
  Truck,
  Users,
  X,
} from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useState } from 'react'
import { BotonTema } from '@/components/panel/tema'
import { api } from '@/lib/cliente'
import { cn } from '@/lib/utils'
import type { Me } from '@/components/panel/encabezado'

interface Seccion {
  ruta: string
  nombre: string
  icono: LucideIcon
  /** When set, the section shows only for the roles it allows. */
  ver?: (me: Me) => boolean
}

const esAdmin = (me: Me) => me.perfil.rol === 'admin'

const SECCIONES: Seccion[] = [
  { ruta: '/reportes', nombre: 'Reportes', icono: BarChart3 },
  { ruta: '/', nombre: 'Inicio', icono: LayoutDashboard },
  { ruta: '/sedes', nombre: 'Sedes y cajas', icono: Store, ver: esAdmin },
  { ruta: '/productos', nombre: 'Productos', icono: Package },
  { ruta: '/categorias', nombre: 'Categorías', icono: Tags },
  { ruta: '/proveedores', nombre: 'Proveedores', icono: Building2 },
  { ruta: '/stock', nombre: 'Stock', icono: Boxes },
  { ruta: '/compras', nombre: 'Compras y envíos', icono: Truck },
  { ruta: '/facturacion', nombre: 'Facturación', icono: ReceiptText, ver: esAdmin },
  { ruta: '/usuarios', nombre: 'Usuarios', icono: Users },
  { ruta: '/cuenta', nombre: 'Mi cuenta', icono: ShieldCheck },
]

function iniciales(nombre: string) {
  return nombre
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('')
}

/**
 * App shell for the panel: fixed sidebar with icon nav on desktop, a drawer on mobile, and
 * a topbar with the theme toggle and the user. Pages render their content as children.
 */
export function Shell({
  me,
  titulo,
  children,
}: {
  me: Me
  titulo?: string
  children: React.ReactNode
}) {
  const router = useRouter()
  const ruta = usePathname()
  const [abierto, setAbierto] = useState(false)

  async function salir() {
    await api('/api/auth/logout', { body: {} }).catch(() => {})
    router.replace('/login')
  }

  const activo = (r: string) => (r === '/' ? ruta === '/' : ruta === r || ruta.startsWith(`${r}/`))

  const nav = (
    <nav className="flex flex-1 flex-col gap-1 px-3 py-4">
      {SECCIONES.filter((s) => !s.ver || s.ver(me)).map((s) => {
        const Icono = s.icono
        return (
          <Link
            key={s.ruta}
            href={s.ruta}
            onClick={() => setAbierto(false)}
            className={cn(
              'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
              activo(s.ruta)
                ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                : 'text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground',
            )}
          >
            <Icono className="size-5 shrink-0" />
            {s.nombre}
          </Link>
        )
      })}
    </nav>
  )

  const marca = (
    <div className="flex h-16 items-center gap-2 border-b border-sidebar-border px-5">
      <Image src="/logo.png" alt="Albert" width={36} height={36} className="size-9" />
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-foreground">{me.comercio.razonSocial}</p>
        <p className="text-xs text-muted-foreground">Albert</p>
      </div>
    </div>
  )

  return (
    <div className="flex min-h-full w-full">
      {/* Sidebar — desktop */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-sidebar-border bg-sidebar lg:flex">
        {marca}
        {nav}
      </aside>

      {/* Sidebar — mobile drawer */}
      {abierto && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="Cerrar menú"
            className="absolute inset-0 bg-foreground/40"
            onClick={() => setAbierto(false)}
          />
          <aside className="absolute inset-y-0 left-0 flex w-64 flex-col bg-sidebar shadow-xl">
            <div className="flex items-center justify-between border-b border-sidebar-border pr-2">
              <div className="flex-1">{marca}</div>
            </div>
            {nav}
          </aside>
        </div>
      )}

      {/* Main column */}
      <div className="flex min-h-full w-full flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-border bg-background/80 px-4 backdrop-blur sm:px-6">
          <button
            type="button"
            aria-label="Abrir menú"
            className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-accent lg:hidden"
            onClick={() => setAbierto((v) => !v)}
          >
            {abierto ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
          <h1 className="truncate text-base font-semibold sm:text-lg">{titulo ?? ''}</h1>
          <div className="ml-auto flex items-center gap-3">
            <BotonTema />
            <div className="flex items-center gap-2">
              <div className="flex size-9 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                {iniciales(me.perfil.nombre)}
              </div>
              <div className="hidden text-right sm:block">
                <p className="text-sm font-medium leading-tight">{me.perfil.nombre}</p>
                <p className="text-xs text-muted-foreground">{ROL_LABEL[me.perfil.rol]}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={salir}
              aria-label="Salir"
              className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            >
              <LogOut className="size-4.5" />
            </button>
          </div>
        </header>
        <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 p-4 sm:p-6">
          {children}
        </main>
      </div>
    </div>
  )
}
