'use client'

import { type Rol } from '@kiosco/shared'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { api, esSinSesion } from '@/lib/cliente'
import { avisarError } from '@/lib/toast'

export interface Me {
  perfil: { id: string; nombre: string; rol: Rol }
  comercio: { razonSocial: string }
  permisos: string[]
}

/** Session of the panel: redirects to /login when there's none; toasts any other load error. */
export function useMe(): { me: Me | null; error: boolean } {
  const router = useRouter()
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    api<Me>('/api/me')
      .then(setMe)
      .catch((e: unknown) => {
        if (esSinSesion(e)) router.replace('/login')
        else {
          setError(true)
          avisarError(e)
        }
      })
  }, [router])
  return { me, error }
}
