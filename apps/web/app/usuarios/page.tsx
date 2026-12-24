'use client'

import { PIN_LARGO, ROL_LABEL, ROLES, ROLES_TODAS_LAS_SEDES, type Rol } from '@kiosco/shared'
import { useCallback, useEffect, useState } from 'react'
import { useMe } from '@/components/panel/encabezado'
import { Shell } from '@/components/panel/shell'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, mensajeDeError } from '@/lib/cliente'

type SedeOpc = { id: string; nombre: string }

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
  const [sedes, setSedes] = useState<SedeOpc[]>([])
  const [editando, setEditando] = useState<{ id: string; sedes: string[] } | null>(null)
  const [pinDe, setPinDe] = useState<{ id: string; nombre: string; rol: Rol } | null>(null)
  const [creando, setCreando] = useState(false)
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
      setPinDe(null)
      setCreando(false)
      await cargar()
    } catch (e) {
      setAviso(mensajeDeError(e))
    }
  }

  const puedeAdmin = me.perfil.rol === 'admin'

  return (
    <Shell me={me} titulo="Usuarios">
      <Card>
        <CardHeader>
          <CardTitle>Usuarios</CardTitle>
          <CardDescription>
            Quiénes entran al panel (con email) y a las cajas (con PIN). Podés crear usuarios y
            cambiarles el PIN desde acá: el PIN viaja por HTTPS, se guarda cifrado y baja a las
            cajas en la próxima sincronización. Desactivar a alguien cierra sus sesiones del panel,
            y las cajas dejan de dejarlo entrar en la próxima sincronización.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {aviso && <p className="text-sm">{aviso}</p>}
          <div>
            {creando ? (
              <NuevoUsuario
                sedes={sedes}
                puedeAdmin={puedeAdmin}
                onCancelar={() => setCreando(false)}
                onCrear={(body) =>
                  void accion(() => api('/api/usuarios', { body }), `Usuario ${body.nombre} creado`)
                }
              />
            ) : (
              <Button size="sm" onClick={() => setCreando(true)}>
                Nuevo usuario
              </Button>
            )}
          </div>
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
                {pinDe?.id === u.id && (
                  <CambiarPin
                    rol={u.rol}
                    onCancelar={() => setPinDe(null)}
                    onGuardar={(body) =>
                      void accion(
                        () => api(`/api/usuarios/${u.id}/pin`, { body }),
                        `PIN de ${u.nombre} actualizado`,
                      )
                    }
                  />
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
              {pinDe?.id !== u.id && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPinDe({ id: u.id, nombre: u.nombre, rol: u.rol })}
                >
                  PIN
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
    </Shell>
  )
}

const pistaPin = (rol: Rol) => {
  const { min, max } = PIN_LARGO[rol]
  return min === max ? `${min} dígitos` : `${min} a ${max} dígitos`
}

interface AltaBody {
  nombre: string
  rol: Rol
  sedes: string[]
  pin: string
  pinConfirmacion: string
}

function NuevoUsuario({
  sedes,
  puedeAdmin,
  onCrear,
  onCancelar,
}: {
  sedes: SedeOpc[]
  puedeAdmin: boolean
  onCrear: (body: AltaBody) => void
  onCancelar: () => void
}) {
  const [nombre, setNombre] = useState('')
  const [rol, setRol] = useState<Rol>('cajero')
  const [sedesSel, setSedesSel] = useState<string[]>([])
  const [pin, setPin] = useState('')
  const [pinConfirmacion, setConfirmacion] = useState('')
  const rolesOpc = ROLES.filter((r) => puedeAdmin || r !== 'admin')
  const necesitaSedes = !ROLES_TODAS_LAS_SEDES.includes(rol)

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border p-4"
      onSubmit={(e) => {
        e.preventDefault()
        onCrear({ nombre: nombre.trim(), rol, sedes: sedesSel, pin, pinConfirmacion })
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1">
          <Label htmlFor="nu-nombre">Nombre</Label>
          <Input
            id="nu-nombre"
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            autoFocus
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="nu-rol">Rol</Label>
          <select
            id="nu-rol"
            className="h-9 rounded-md border bg-transparent px-3 text-sm"
            value={rol}
            onChange={(e) => setRol(e.target.value as Rol)}
          >
            {rolesOpc.map((r) => (
              <option key={r} value={r}>
                {ROL_LABEL[r]}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1">
          <Label htmlFor="nu-pin">PIN ({pistaPin(rol)})</Label>
          <Input
            id="nu-pin"
            inputMode="numeric"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="nu-pin2">Repetir PIN</Label>
          <Input
            id="nu-pin2"
            inputMode="numeric"
            value={pinConfirmacion}
            onChange={(e) => setConfirmacion(e.target.value)}
          />
        </div>
      </div>
      {necesitaSedes && (
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">Sedes</span>
          <div className="flex flex-wrap gap-3">
            {sedes.map((s) => (
              <label key={s.id} className="flex items-center gap-1 text-sm">
                <input
                  type="checkbox"
                  checked={sedesSel.includes(s.id)}
                  onChange={(e) =>
                    setSedesSel(
                      e.target.checked ? [...sedesSel, s.id] : sedesSel.filter((x) => x !== s.id),
                    )
                  }
                />
                {s.nombre}
              </label>
            ))}
          </div>
        </div>
      )}
      <div className="flex gap-2">
        <Button size="sm" type="submit">
          Crear
        </Button>
        <Button size="sm" type="button" variant="ghost" onClick={onCancelar}>
          Cancelar
        </Button>
      </div>
    </form>
  )
}

function CambiarPin({
  rol,
  onGuardar,
  onCancelar,
}: {
  rol: Rol
  onGuardar: (body: { pin: string; pinConfirmacion: string }) => void
  onCancelar: () => void
}) {
  const [pin, setPin] = useState('')
  const [pinConfirmacion, setConfirmacion] = useState('')
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        onGuardar({ pin, pinConfirmacion })
      }}
    >
      <div className="grid gap-1">
        <Label htmlFor={`pin-${rol}`}>PIN nuevo ({pistaPin(rol)})</Label>
        <Input
          id={`pin-${rol}`}
          inputMode="numeric"
          className="w-28"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          autoFocus
        />
      </div>
      <Input
        inputMode="numeric"
        className="w-28"
        placeholder="Repetir"
        value={pinConfirmacion}
        onChange={(e) => setConfirmacion(e.target.value)}
      />
      <Button size="sm" type="submit">
        Guardar PIN
      </Button>
      <Button size="sm" type="button" variant="ghost" onClick={onCancelar}>
        Cancelar
      </Button>
    </form>
  )
}
