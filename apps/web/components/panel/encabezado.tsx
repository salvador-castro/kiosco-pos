'use client'

import { ROL_LABEL, type Rol } from '@kiosco/shared'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { api, esSinSesion, mensajeDeError } from '@/lib/cliente'
import { cn } from '@/lib/utils'

export interface Me {
  perfil: { id: string; nombre: string; rol: Rol }
  comercio: { razonSocial: string }
  permisos: string[]
}

const SECCIONES = [
  { ruta: '/', nombre: 'Sedes y cajas' },
  { ruta: '/productos', nombre: 'Productos' },
  { ruta: '/stock', nombre: 'Stock' },
  { ruta: '/compras', nombre: 'Compras y envíos' },
  { ruta: '/facturacion', nombre: 'Facturación' },
  { ruta: '/reportes', nombre: 'Reportes' },
  { ruta: '/usuarios', nombre: 'Usuarios' },
] as const

/** Session of the panel: redirects to /login when there's none. */
export function useMe(): { me: Me | null; error: string | null } {
  const router = useRouter()
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    api<Me>('/api/me')
      .then(setMe)
      .catch((e: unknown) => {
        if (esSinSesion(e)) router.replace('/login')
        else setError(mensajeDeError(e))
      })
  }, [router])
  return { me, error }
}

export function Encabezado({ me }: { me: Me }) {
  const router = useRouter()
  const ruta = usePathname()
  async function salir() {
    await api('/api/auth/logout', { body: {} }).catch(() => {})
    router.replace('/login')
  }
  return (
    <header className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">{me.comercio.razonSocial}</h1>
          <p className="text-sm text-muted-foreground">
            {me.perfil.nombre} · {ROL_LABEL[me.perfil.rol]}
          </p>
        </div>
        <Button variant="outline" onClick={salir}>
          Salir
        </Button>
      </div>
      <nav className="flex flex-wrap gap-1 border-b pb-2">
        {SECCIONES.map((s) => (
          <Link
            key={s.ruta}
            href={s.ruta}
            className={cn(
              'rounded-md px-3 py-1.5 text-sm hover:bg-muted',
              ruta === s.ruta && 'bg-muted font-medium',
            )}
          >
            {s.nombre}
          </Link>
        ))}
      </nav>
    </header>
  )
}
