import { APP_NAME } from '@kiosco/shared'
import { useQuery } from '@tanstack/react-query'
import logo from '@/assets/logo.png'
import { Navigate, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { SelectorPerfil } from '@/components/selector-perfil'
import { VersionApp } from '@/components/version-app'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { db } from '@/db/client'
import { intentarLogin, perfilesActivos } from '@/db/repos/login'
import { tauriPins } from '@/lib/pins'
import { mensajeError } from '@/lib/errores'
import { alIniciarSesion } from '@/stores/carrito'
import { useSesion } from '@/stores/sesion'

export function LoginPage() {
  const { caja, perfil, ultimoPerfilId, iniciar } = useSesion()
  const navigate = useNavigate()
  const sedeId = caja?.sede.id ?? ''
  const perfiles = useQuery({
    queryKey: ['perfiles', 'activos', sedeId],
    queryFn: () => perfilesActivos(db, sedeId),
    enabled: !!caja,
  })

  if (!caja) return <Navigate to="/" replace />
  if (perfil) return <Navigate to="/caja" replace />

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-lg">
        <CardHeader className="text-center">
          <img src={logo} alt={APP_NAME} className="mx-auto mb-2 size-20" />
          <CardTitle className="text-xl">
            {APP_NAME} <VersionApp className="align-middle" />
          </CardTitle>
          <CardDescription>
            {caja.sede.nombre} · {caja.nombre} · ¿Quién usa la caja?
          </CardDescription>
        </CardHeader>
        <CardContent>
          {perfiles.isError && (
            <p className="text-center text-destructive">
              No se pudieron cargar los usuarios: {String(perfiles.error)}
            </p>
          )}
          {perfiles.data && (
            <SelectorPerfil
              cajaId={caja.id}
              perfiles={perfiles.data}
              inicialId={ultimoPerfilId}
              intentar={(perfilId, pin) =>
                intentarLogin(db, tauriPins, { cajaId: caja.id, sedeId, perfilId, pin })
              }
              onOk={(p) => {
                alIniciarSesion(p)
                  .then(() => {
                    iniciar(p)
                    void navigate('/caja', { replace: true })
                  })
                  .catch((e: unknown) => toast.error(mensajeError(e)))
              }}
            />
          )}
        </CardContent>
      </Card>
    </div>
  )
}
