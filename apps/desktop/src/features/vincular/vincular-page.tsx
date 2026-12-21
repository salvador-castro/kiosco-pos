import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Monitor, MonitorCheck } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Campo } from '@/components/campo'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { db } from '@/db/client'
import { aplicarVinculacion } from '@/db/repos/vinculacion-servidor'
import { mensajeError } from '@/lib/errores'
import { servidor, type SedeServidor } from '@/lib/servidor'
import { useSesion } from '@/stores/sesion'

type Paso =
  | { tipo: 'credenciales' }
  | { tipo: 'enrolar'; qr: string; secreto: string }
  | { tipo: 'verificar' }
  | { tipo: 'caja' }

type Caja = SedeServidor['cajas'][number]

/**
 * First run in production (PROJECT_SPEC §3.1): an admin or dueño logs in against the server
 * (email + password + TOTP), picks the sede and the caja, and the PC downloads what it
 * needs to work offline. The development wizard is only reachable from here in dev builds.
 */
export function VincularPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const setCaja = useSesion((s) => s.setCaja)
  const [paso, setPaso] = useState<Paso>({ tipo: 'credenciales' })
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [codigo, setCodigo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [sedeId, setSedeId] = useState<string | null>(null)
  const [reemplazo, setReemplazo] = useState<Caja | null>(null)

  const url = useQuery({ queryKey: ['servidor-url'], queryFn: servidor.url, staleTime: Infinity })
  const sedes = useQuery({
    queryKey: ['servidor-sedes'],
    queryFn: servidor.sedes,
    enabled: paso.tipo === 'caja',
  })

  async function accion(e: FormEvent | null, fn: () => Promise<void>) {
    e?.preventDefault()
    setError(null)
    setEnviando(true)
    try {
      await fn()
    } catch (err) {
      setError(mensajeError(err))
    } finally {
      setEnviando(false)
    }
  }

  const ingresar = (e: FormEvent) =>
    accion(e, async () => {
      const r = await servidor.login(email, password)
      setPassword('')
      if (r.paso === 'verificar') return setPaso({ tipo: 'verificar' })
      setPaso({ tipo: 'enrolar', ...(await servidor.mfaEnrolar()) })
    })

  const verificar = (e: FormEvent) =>
    accion(e, async () => {
      await servidor.mfaVerificar(codigo)
      setCodigo('')
      setPaso({ tipo: 'caja' })
    })

  const vincular = (caja: Caja, reemplazar: boolean) =>
    accion(null, async () => {
      const r = await servidor.vincular(caja.id, reemplazar)
      const local = await aplicarVinculacion(db, r)
      setCaja(local)
      await queryClient.invalidateQueries()
      toast.success(`PC vinculada a ${local.sede.nombre} · ${local.nombre}`)
      void navigate('/login', { replace: true })
    })

  const volver = () =>
    accion(null, async () => {
      await servidor.cerrarSesion()
      setPaso({ tipo: 'credenciales' })
      setSedeId(null)
    })

  const sede = sedes.data?.find((s) => s.id === sedeId) ?? null

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle>Vincular esta PC</CardTitle>
          <CardDescription>
            {paso.tipo === 'credenciales' &&
              'Un administrador o el dueño ingresa con su cuenta del panel para asignar esta PC a una caja.'}
            {paso.tipo === 'enrolar' &&
              'Primera vez: escaneá el código con tu app de autenticación y escribí los 6 dígitos.'}
            {paso.tipo === 'verificar' &&
              'Escribí el código de 6 dígitos de tu app de autenticación.'}
            {paso.tipo === 'caja' &&
              (sede ? `Elegí la caja de ${sede.nombre}.` : 'Elegí la sede donde está esta PC.')}
          </CardDescription>
        </CardHeader>

        {paso.tipo === 'credenciales' && (
          <form onSubmit={ingresar} noValidate>
            <CardContent className="space-y-4">
              <Campo id="email" label="Email">
                <Input
                  id="email"
                  type="email"
                  autoFocus
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </Campo>
              <Campo id="password" label="Contraseña">
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Campo>
              {error && <p className="text-sm text-destructive">{error}</p>}
            </CardContent>
            <CardFooter className="flex-col items-stretch gap-3">
              <Button type="submit" disabled={enviando || !email || !password}>
                {enviando ? 'Ingresando…' : 'Ingresar'}
              </Button>
              <p className="text-center text-xs text-muted-foreground">
                Servidor: {url.data ?? '…'}
              </p>
              {import.meta.env.DEV && (
                <Button asChild variant="link" size="sm">
                  <Link to="/setup">Configuración local sin servidor (solo desarrollo)</Link>
                </Button>
              )}
            </CardFooter>
          </form>
        )}

        {(paso.tipo === 'enrolar' || paso.tipo === 'verificar') && (
          <form onSubmit={verificar} noValidate>
            <CardContent className="space-y-4">
              {paso.tipo === 'enrolar' && (
                <div className="flex flex-col items-center gap-2">
                  <img
                    src={paso.qr}
                    alt="Código QR para la app de autenticación"
                    width={200}
                    height={200}
                  />
                  <p className="text-center text-xs text-muted-foreground">
                    ¿No podés escanear? Cargá esta clave a mano:
                    <br />
                    <code className="font-mono break-all select-all">{paso.secreto}</code>
                  </p>
                </div>
              )}
              <Campo id="codigo" label="Código">
                <Input
                  id="codigo"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  autoFocus
                  value={codigo}
                  onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))}
                />
              </Campo>
              {error && <p className="text-sm text-destructive">{error}</p>}
            </CardContent>
            <CardFooter className="justify-between">
              <Button type="button" variant="ghost" onClick={() => void volver()}>
                Volver
              </Button>
              <Button type="submit" disabled={enviando || codigo.length !== 6}>
                {enviando ? 'Verificando…' : 'Verificar'}
              </Button>
            </CardFooter>
          </form>
        )}

        {paso.tipo === 'caja' && (
          <>
            <CardContent className="space-y-3">
              {sedes.isPending && <p className="text-sm text-muted-foreground">Cargando…</p>}
              {sedes.isError && (
                <p className="text-sm text-destructive">{mensajeError(sedes.error)}</p>
              )}
              {sedes.data?.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  El comercio no tiene sedes. Crealas en el panel web y volvé a intentar.
                </p>
              )}
              {!sede &&
                sedes.data?.map((s) => (
                  <Button
                    key={s.id}
                    variant="outline"
                    className="w-full justify-between"
                    onClick={() => setSedeId(s.id)}
                  >
                    <span>
                      {s.nombre} <span className="text-muted-foreground">({s.codigo})</span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {s.cajas.filter((c) => !c.pcVinculada).length} de {s.cajas.length} cajas
                      libres
                    </span>
                  </Button>
                ))}
              {sede?.cajas.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  {sede.nombre} no tiene cajas. Agregalas en el panel web.
                </p>
              )}
              {sede?.cajas.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-3 rounded-md border p-3"
                >
                  <div className="flex items-center gap-2">
                    {c.pcVinculada ? (
                      <MonitorCheck className="size-4 text-muted-foreground" />
                    ) : (
                      <Monitor className="size-4" />
                    )}
                    <span>
                      #{c.numero} {c.nombre}
                    </span>
                    {c.pcVinculada && <Badge variant="secondary">Ya tiene PC</Badge>}
                  </div>
                  {c.pcVinculada ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={enviando}
                      onClick={() => setReemplazo(c)}
                    >
                      Reemplazar PC
                    </Button>
                  ) : (
                    <Button size="sm" disabled={enviando} onClick={() => void vincular(c, false)}>
                      Vincular
                    </Button>
                  )}
                </div>
              ))}
              {error && <p className="text-sm text-destructive">{error}</p>}
            </CardContent>
            <CardFooter className="justify-between">
              <Button
                variant="ghost"
                onClick={() => (sede ? setSedeId(null) : void volver())}
                disabled={enviando}
              >
                {sede ? 'Otra sede' : 'Salir'}
              </Button>
              {enviando && <span className="text-sm text-muted-foreground">Vinculando…</span>}
            </CardFooter>
          </>
        )}
      </Card>

      <AlertDialog open={reemplazo !== null} onOpenChange={(o) => !o && setReemplazo(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Reemplazar la PC de {reemplazo?.nombre}?</AlertDialogTitle>
            <AlertDialogDescription>
              La PC que hoy usa esta caja deja de estar vinculada y no puede sincronizar más. Usalo
              cuando se reinstala o se cambia la computadora.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (reemplazo) void vincular(reemplazo, true)
                setReemplazo(null)
              }}
            >
              Reemplazar PC
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
