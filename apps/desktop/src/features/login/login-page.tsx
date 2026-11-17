import { APP_NAME } from '@kiosco/shared'
import { useQuery } from '@tanstack/react-query'
import { Navigate, useNavigate } from 'react-router'
import { SelectorPerfil } from '@/components/selector-perfil'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { db } from '@/db/client'
import { intentarLogin, perfilesActivos } from '@/db/repos/login'
import { tauriPins } from '@/lib/pins'
import { useSesion } from '@/stores/sesion'

export function LoginPage() {
  const { terminal, perfil, ultimoPerfilId, iniciar } = useSesion()
  const navigate = useNavigate()
  const perfiles = useQuery({
    queryKey: ['perfiles', 'activos'],
    queryFn: () => perfilesActivos(db),
  })

  if (!terminal) return <Navigate to="/" replace />
  if (perfil) return <Navigate to="/caja" replace />

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-lg">
        <CardHeader className="text-center">
          <CardTitle className="text-xl">{APP_NAME}</CardTitle>
          <CardDescription>{terminal.nombre} · ¿Quién usa la caja?</CardDescription>
        </CardHeader>
        <CardContent>
          {perfiles.isError && (
            <p className="text-center text-destructive">
              No se pudieron cargar los usuarios: {String(perfiles.error)}
            </p>
          )}
          {perfiles.data && (
            <SelectorPerfil
              terminalId={terminal.id}
              perfiles={perfiles.data}
              inicialId={ultimoPerfilId}
              intentar={(perfilId, pin) =>
                intentarLogin(db, tauriPins, { terminalId: terminal.id, perfilId, pin })
              }
              onOk={(p) => {
                iniciar(p)
                void navigate('/caja', { replace: true })
              }}
            />
          )}
        </CardContent>
      </Card>
    </div>
  )
}
