'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Encabezado, type Me } from '@/components/panel/encabezado'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, esSinSesion, mensajeDeError } from '@/lib/cliente'

interface Sede {
  id: string
  nombre: string
  codigo: string
  domicilio: string | null
  cajas: {
    id: string
    nombre: string
    numero: number
    pcVinculada: boolean
    ultimaSync: string | null
    versionApp: string | null
    estadoCola: {
      pendientes: number
      conError: number
      ultimoError: string | null
      erroresPull: number
      ultimoErrorPull: string | null
    } | null
  }[]
}

/** What the caja couldn't upload or apply, as it reported it in its last sync. */
function EstadoCola({ e }: { e: NonNullable<Sede['cajas'][number]['estadoCola']> }) {
  if (!e.pendientes && !e.erroresPull) return null
  return (
    <div className="ml-8 flex flex-col gap-0.5 text-xs">
      {e.pendientes > 0 && (
        <span className={e.conError ? 'text-destructive' : 'text-muted-foreground'}>
          {e.pendientes === 1 ? '1 cambio sin subir' : `${e.pendientes} cambios sin subir`}
          {e.conError > 0 && ` (${e.conError} rechazados por el servidor)`}
          {e.ultimoError && `: ${e.ultimoError}`}
        </span>
      )}
      {e.erroresPull > 0 && (
        <span className="text-destructive">
          {e.erroresPull === 1
            ? '1 dato del servidor no se pudo aplicar en la caja'
            : `${e.erroresPull} datos del servidor no se pudieron aplicar en la caja`}
          {e.ultimoErrorPull && `: ${e.ultimoErrorPull}`}
        </span>
      )}
    </div>
  )
}

/** "hace 2 min", "hace 3 h", or the date; never synced → "nunca sincronizó". */
function haceCuanto(iso: string | null): string {
  if (!iso) return 'nunca sincronizó'
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (min < 1) return 'sincronizó recién'
  if (min < 60) return `sincronizó hace ${min} min`
  if (min < 24 * 60) return `sincronizó hace ${Math.round(min / 60)} h`
  return `última sincronización: ${new Date(iso).toLocaleString('es-AR')}`
}

export default function PanelPage() {
  const router = useRouter()
  const [me, setMe] = useState<Me | null>(null)
  const [sedes, setSedes] = useState<Sede[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    try {
      const [m, s] = await Promise.all([api<Me>('/api/me'), api<{ sedes: Sede[] }>('/api/sedes')])
      setMe(m)
      setSedes(s.sedes)
    } catch (e) {
      if (esSinSesion(e)) router.replace('/login')
      else setError(mensajeDeError(e))
    }
  }, [router])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void cargar()
  }, [cargar])

  if (error) return <p className="p-6 text-destructive">{error}</p>
  if (!me || !sedes) return <p className="p-6 text-muted-foreground">Cargando…</p>

  const gestiona = me.permisos.includes('sedes.gestionar')

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 p-6">
      <Encabezado me={me} />

      <section className="flex flex-col gap-4">
        <h2 className="text-lg font-medium">Sedes y cajas</h2>
        {sedes.length === 0 && (
          <p className="text-sm text-muted-foreground">Todavía no hay sedes. Creá la primera.</p>
        )}
        {sedes.map((s) => (
          <Card key={s.id}>
            <CardHeader>
              <CardTitle>
                {s.nombre} <Badge variant="secondary">{s.codigo}</Badge>
              </CardTitle>
              {s.domicilio && <CardDescription>{s.domicilio}</CardDescription>}
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {s.cajas.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sin cajas.</p>
              ) : (
                <ul className="flex flex-col gap-1 text-sm">
                  {s.cajas.map((c) => (
                    <li key={c.id} className="flex flex-col gap-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono">#{c.numero}</span> {c.nombre}
                        <Badge variant={c.pcVinculada ? 'default' : 'outline'}>
                          {c.pcVinculada ? 'PC vinculada' : 'Sin PC'}
                        </Badge>
                        {c.pcVinculada && (
                          <span
                            className="text-xs text-muted-foreground"
                            title={
                              c.ultimaSync
                                ? new Date(c.ultimaSync).toLocaleString('es-AR')
                                : undefined
                            }
                          >
                            {haceCuanto(c.ultimaSync)}
                            {c.versionApp ? ` · v${c.versionApp}` : ''}
                          </span>
                        )}
                      </div>
                      {c.estadoCola && <EstadoCola e={c.estadoCola} />}
                    </li>
                  ))}
                </ul>
              )}
              {gestiona && <NuevaCaja sede={s} alCrear={cargar} />}
            </CardContent>
          </Card>
        ))}
        {gestiona && <NuevaSede alCrear={cargar} />}
      </section>
    </main>
  )
}

function useFormulario(alCrear: () => Promise<void>) {
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  async function enviar(e: FormEvent<HTMLFormElement>, ruta: string, body: unknown) {
    e.preventDefault()
    const form = e.currentTarget
    setError(null)
    setEnviando(true)
    try {
      await api(ruta, { body })
      form.reset()
      await alCrear()
    } catch (err) {
      setError(mensajeDeError(err))
    } finally {
      setEnviando(false)
    }
  }
  return { error, enviando, enviar }
}

function NuevaSede({ alCrear }: { alCrear: () => Promise<void> }) {
  const { error, enviando, enviar } = useFormulario(alCrear)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Nueva sede</CardTitle>
        <CardDescription>
          Los datos fiscales de la sede (si factura con otro CUIT) se cargan más adelante.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-3 sm:grid-cols-[2fr_1fr_3fr_auto] sm:items-end"
          onSubmit={(e) => {
            const f = new FormData(e.currentTarget)
            void enviar(e, '/api/sedes', {
              nombre: f.get('nombre'),
              codigo: f.get('codigo'),
              domicilio: f.get('domicilio'),
            })
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="sede-nombre">Nombre</Label>
            <Input id="sede-nombre" name="nombre" required placeholder="Medrano" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="sede-codigo">Código</Label>
            <Input id="sede-codigo" name="codigo" required maxLength={4} placeholder="MED" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="sede-domicilio">Domicilio</Label>
            <Input id="sede-domicilio" name="domicilio" placeholder="Av. Medrano 951" />
          </div>
          <Button type="submit" disabled={enviando}>
            Crear
          </Button>
          {error && <p className="text-sm text-destructive sm:col-span-4">{error}</p>}
        </form>
      </CardContent>
    </Card>
  )
}

function NuevaCaja({ sede, alCrear }: { sede: Sede; alCrear: () => Promise<void> }) {
  const { error, enviando, enviar } = useFormulario(alCrear)
  const siguiente = Math.max(0, ...sede.cajas.map((c) => c.numero)) + 1
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        const f = new FormData(e.currentTarget)
        void enviar(e, `/api/sedes/${sede.id}/cajas`, {
          nombre: f.get('nombre'),
          numero: f.get('numero'),
        })
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`caja-nombre-${sede.id}`} className="text-xs">
          Nueva caja
        </Label>
        <Input
          id={`caja-nombre-${sede.id}`}
          name="nombre"
          required
          defaultValue={`Caja ${siguiente}`}
          key={`n${siguiente}`}
          className="w-40"
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`caja-numero-${sede.id}`} className="text-xs">
          Número
        </Label>
        <Input
          id={`caja-numero-${sede.id}`}
          name="numero"
          type="number"
          min={1}
          max={99}
          required
          defaultValue={siguiente}
          key={`k${siguiente}`}
          className="w-20"
        />
      </div>
      <Button type="submit" size="sm" variant="secondary" disabled={enviando}>
        Agregar
      </Button>
      {error && <p className="w-full text-sm text-destructive">{error}</p>}
    </form>
  )
}
