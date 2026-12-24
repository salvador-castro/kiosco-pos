'use client'

import { type Rol } from '@kiosco/shared'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { api, esSinSesion, mensajeDeError } from '@/lib/cliente'

export interface Me {
  perfil: { id: string; nombre: string; rol: Rol }
  comercio: { razonSocial: string }
  permisos: string[]
}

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
