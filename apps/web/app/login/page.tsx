'use client'

import { Eye, EyeOff } from 'lucide-react'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import { BotonTema } from '@/components/panel/tema'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, mensajeDeError } from '@/lib/cliente'

type Paso =
  | { tipo: 'credenciales' }
  | { tipo: 'enrolar'; qr: string; secreto: string }
  | { tipo: 'verificar' }
  | { tipo: 'codigos'; codigos: string[] }

export default function LoginPage() {
  const router = useRouter()
  const [paso, setPaso] = useState<Paso>({ tipo: 'credenciales' })
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [verPassword, setVerPassword] = useState(false)
  const [codigo, setCodigo] = useState('')
  const [recuperacion, setRecuperacion] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  async function enviar(e: FormEvent, accion: () => Promise<void>) {
    e.preventDefault()
    setError(null)
    setEnviando(true)
    try {
      await accion()
    } catch (err) {
      setError(mensajeDeError(err))
    } finally {
      setEnviando(false)
    }
  }

  const ingresar = (e: FormEvent) =>
    enviar(e, async () => {
      const r = await api<{ paso: 'enrolar' | 'verificar' }>('/api/auth/login', {
        body: { email, password },
      })
      setPassword('')
      if (r.paso === 'verificar') return setPaso({ tipo: 'verificar' })
      const m = await api<{ qr: string; secreto: string }>('/api/auth/mfa/enrolar', { body: {} })
      setPaso({ tipo: 'enrolar', ...m })
    })

  const verificar = (e: FormEvent) =>
    enviar(e, async () => {
      const r = await api<{ codigosRecuperacion?: string[] }>('/api/auth/mfa/verificar', {
        body: { codigo: codigo.trim() },
      })
      setCodigo('')
      // First enrollment hands over the recovery codes: show them once before entering.
      if (r.codigosRecuperacion?.length) {
        return setPaso({ tipo: 'codigos', codigos: r.codigosRecuperacion })
      }
      router.replace('/')
    })

  const codigoListo = recuperacion
    ? codigo.replace(/[^a-z0-9]/gi, '').length >= 10
    : codigo.length === 6

  const subtitulo =
    paso.tipo === 'credenciales'
      ? 'Ingresá con tu email y contraseña para administrar el kiosco.'
      : paso.tipo === 'enrolar'
        ? 'Primera vez: escaneá el código con tu app de autenticación (Google Authenticator, Authy, etc.) y escribí los 6 dígitos.'
        : paso.tipo === 'codigos'
          ? 'Guardá estos códigos de recuperación en un lugar seguro: son tu forma de entrar si perdés el teléfono.'
          : recuperacion
            ? 'Escribí uno de tus códigos de recuperación (podés usar cada uno una sola vez).'
            : 'Escribí el código de 6 dígitos de tu app de autenticación.'

  return (
    <div className="grid min-h-full w-full flex-1 lg:grid-cols-2">
      {/* Form column */}
      <div className="relative flex flex-col justify-center px-6 py-12 sm:px-12">
        <div className="absolute right-6 top-6">
          <BotonTema />
        </div>
        <div className="mx-auto w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2 lg:hidden">
            <Image src="/logo.png" alt="Albert" width={40} height={40} className="size-10" />
            <span className="text-lg font-semibold">Albert</span>
          </div>

          <h1 className="text-2xl font-semibold tracking-tight">Iniciar sesión</h1>
          <p className="mt-2 text-sm text-muted-foreground">{subtitulo}</p>

          <div className="mt-8">
            {paso.tipo === 'credenciales' ? (
              <form className="flex flex-col gap-5" onSubmit={ingresar}>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="username"
                    required
                    placeholder="vos@ejemplo.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="password">Contraseña</Label>
                  <div className="relative">
                    <Input
                      id="password"
                      type={verPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      placeholder="Tu contraseña"
                      className="pr-10"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      aria-label={verPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                      onClick={() => setVerPassword((v) => !v)}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
                    >
                      {verPassword ? <EyeOff className="size-4.5" /> : <Eye className="size-4.5" />}
                    </button>
                  </div>
                </div>
                {error && <p className="text-sm text-destructive">{error}</p>}
                <Button type="submit" className="w-full" disabled={enviando}>
                  {enviando ? 'Ingresando…' : 'Ingresar'}
                </Button>
              </form>
            ) : paso.tipo === 'codigos' ? (
              <div className="flex flex-col gap-5">
                <div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-card p-4">
                  {paso.codigos.map((c) => (
                    <code key={c} className="font-mono text-sm tracking-wider select-all">
                      {c}
                    </code>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  Cada código sirve una sola vez. Si se te acaban o los perdés, generá nuevos desde
                  el panel (Mi cuenta → Códigos de recuperación).
                </p>
                <Button type="button" className="w-full" onClick={() => router.replace('/')}>
                  Ya los guardé, continuar
                </Button>
              </div>
            ) : (
              <form className="flex flex-col gap-5" onSubmit={verificar}>
                {paso.tipo === 'enrolar' && (
                  <div className="flex flex-col items-center gap-2 rounded-xl border border-border bg-card p-4">
                    {/* eslint-disable-next-line @next/next/no-img-element -- data: URL generated by the API */}
                    <img
                      src={paso.qr}
                      alt="Código QR para la app de autenticación"
                      width={200}
                      height={200}
                      className="rounded-lg"
                    />
                    <p className="text-center text-xs text-muted-foreground">
                      ¿No podés escanear? Cargá esta clave a mano:
                      <br />
                      <code className="font-mono break-all select-all">{paso.secreto}</code>
                    </p>
                  </div>
                )}
                <div className="flex flex-col gap-2">
                  <Label htmlFor="codigo">
                    {recuperacion ? 'Código de recuperación' : 'Código'}
                  </Label>
                  <Input
                    id="codigo"
                    inputMode={recuperacion ? 'text' : 'numeric'}
                    autoComplete="one-time-code"
                    maxLength={recuperacion ? 11 : 6}
                    required
                    autoFocus
                    placeholder={recuperacion ? 'xxxxx-xxxxx' : undefined}
                    className="text-center text-lg tracking-[0.3em]"
                    value={codigo}
                    onChange={(e) =>
                      setCodigo(
                        recuperacion
                          ? e.target.value.toLowerCase()
                          : e.target.value.replace(/\D/g, ''),
                      )
                    }
                  />
                </div>
                {error && <p className="text-sm text-destructive">{error}</p>}
                <Button type="submit" className="w-full" disabled={enviando || !codigoListo}>
                  {enviando ? 'Verificando…' : 'Verificar'}
                </Button>
                {paso.tipo === 'verificar' && (
                  <button
                    type="button"
                    className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                    onClick={() => {
                      setRecuperacion((v) => !v)
                      setCodigo('')
                      setError(null)
                    }}
                  >
                    {recuperacion
                      ? 'Usar el código de la app'
                      : 'Perdí el acceso a la app: usar un código de recuperación'}
                  </button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full"
                  onClick={() => {
                    setPaso({ tipo: 'credenciales' })
                    setCodigo('')
                    setRecuperacion(false)
                    setError(null)
                  }}
                >
                  Volver
                </Button>
              </form>
            )}
          </div>
        </div>
      </div>

      {/* Brand column */}
      <div className="relative hidden overflow-hidden bg-primary lg:flex lg:flex-col lg:items-center lg:justify-center">
        <div
          aria-hidden
          className="absolute inset-0 opacity-20"
          style={{
            backgroundImage: 'radial-gradient(circle at 1px 1px, white 1px, transparent 0)',
            backgroundSize: '28px 28px',
          }}
        />
        <div className="relative flex flex-col items-center gap-5 px-12 text-center text-primary-foreground">
          <Image
            src="/logo.png"
            alt="Albert"
            width={112}
            height={112}
            className="size-28 drop-shadow-lg"
          />
          <div>
            <p className="text-2xl font-semibold">Albert</p>
            <p className="mt-2 max-w-xs text-sm text-primary-foreground/80">
              Panel de administración: productos, stock, ventas, facturación y usuarios de todas tus
              sedes.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
