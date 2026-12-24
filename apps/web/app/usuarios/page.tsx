'use client'

import { ROL_LABEL, type Rol } from '@kiosco/shared'
import { useCallback, useEffect, useState } from 'react'
import { Encabezado, useMe } from '@/components/panel/encabezado'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { api, mensajeDeError } from '@/lib/cliente'

interface Usuario {
  id: string
  nombre: string
  email: string | null
  rol: Rol
  activo: boolean
  tienePin: boolean
  todasLasSedes: boolean
  sedes: { id: string; nombre: string }[]
}

export default function UsuariosPage() {
  const { me, error } = useMe()
  const [usuarios, setUsuarios] = useState<Usuario[] | null>(null)
  const [sedes, setSedes] = useState<{ id: string; nombre: string }[]>([])
  const [editando, setEditando] = useState<{ id: string; sedes: string[] } | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    try {
      setUsuarios((await api<{ usuarios: Usuario[] }>('/api/usuarios')).usuarios)
    } catch (e) {
      setAviso(mensajeDeError(e))
    }
  }, [])

  useEffect(() => {
    if (!me) return
    void api<{ sedes: { id: string; nombre: string }[] }>('/api/sedes').then(
      (r) => setSedes(r.sedes),
      () => undefined,
    )
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void cargar()
  }, [me, cargar])

  if (error) return <p className="p-6 text-destructive">{error}</p>
  if (!me) return <p className="p-6 text-muted-foreground">Cargando…</p>

  async function accion(fn: () => Promise<unknown>, ok: string) {
    setAviso(null)
    try {
      await fn()
      setAviso(ok)
      setEditando(null)
      await cargar()
    } catch (e) {
      setAviso(mensajeDeError(e))
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 p-6">
      <Encabezado me={me} />
      <Card>
        <CardHeader>
          <CardTitle>Usuarios</CardTitle>
          <CardDescription>
            Quiénes entran al panel (con email) y a las cajas (con PIN). Los usuarios nuevos y los
            PIN se cargan en la caja (Usuarios), así el PIN nunca viaja. Desactivar a alguien cierra
            sus sesiones del panel, y las cajas dejan de dejarlo entrar en la próxima
            sincronización.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {aviso && <p className="text-sm">{aviso}</p>}
          {usuarios?.map((u) => (
            <div key={u.id} className="flex flex-wrap items-start gap-3 border-b pb-3">
              <div className="min-w-56 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  {u.nombre}
                  <Badge variant="secondary">{ROL_LABEL[u.rol]}</Badge>
                  {!u.activo && <Badge variant="outline">Inactivo</Badge>}
                  {u.id === me.perfil.id && <Badge variant="outline">Vos</Badge>}
                </div>
                <div className="text-xs text-muted-foreground">
                  {[
                    u.email ? `Panel: ${u.email}` : null,
                    u.tienePin ? 'Caja: con PIN' : 'Caja: sin PIN',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
                <div className="text-xs text-muted-foreground">
                  {u.todasLasSedes
                    ? 'Todas las sedes'
                    : u.sedes.map((s) => s.nombre).join(', ') || 'Sin sede'}
                </div>
                {editando?.id === u.id && (
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    {sedes.map((s) => (
                      <label key={s.id} className="flex items-center gap-1 text-sm">
                        <input
                          type="checkbox"
                          checked={editando.sedes.includes(s.id)}
                          onChange={(e) =>
                            setEditando({
                              id: u.id,
                              sedes: e.target.checked
                                ? [...editando.sedes, s.id]
                                : editando.sedes.filter((x) => x !== s.id),
                            })
                          }
                        />
                        {s.nombre}
                      </label>
                    ))}
                    <Button
                      size="sm"
                      onClick={() =>
                        void accion(
                          () =>
                            api(`/api/usuarios/${u.id}/sedes`, { body: { sedes: editando.sedes } }),
                          `Sedes de ${u.nombre} actualizadas`,
                        )
                      }
                    >
                      Guardar
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditando(null)}>
                      Cancelar
                    </Button>
                  </div>
                )}
              </div>
              {!u.todasLasSedes && editando?.id !== u.id && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setEditando({ id: u.id, sedes: u.sedes.map((s) => s.id) })}
                >
                  Sedes
                </Button>
              )}
              {u.id !== me.perfil.id && (
                <Button
                  size="sm"
                  variant={u.activo ? 'outline' : 'default'}
                  onClick={() => {
                    if (u.activo && !window.confirm(`¿Desactivar a ${u.nombre}?`)) return
                    void accion(
                      () => api(`/api/usuarios/${u.id}/activo`, { body: { activo: !u.activo } }),
                      u.activo ? `${u.nombre} quedó inactivo` : `${u.nombre} está activo otra vez`,
                    )
                  }}
                >
                  {u.activo ? 'Desactivar' : 'Reactivar'}
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </main>
  )
}
