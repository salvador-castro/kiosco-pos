'use client'

import {
  cambioRolRequierePin,
  PIN_LARGO,
  rolDePanel,
  ROL_LABEL,
  ROLES,
  ROLES_TODAS_LAS_SEDES,
  type Rol,
} from '@kiosco/shared'
import { useCallback, useEffect, useState } from 'react'
import { useMe } from '@/components/panel/encabezado'
import { Shell } from '@/components/panel/shell'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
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
  tieneClave: boolean
  todasLasSedes: boolean
  sedes: { id: string; nombre: string }[]
}

type Modal =
  | { tipo: 'nuevo' }
  | { tipo: 'editar'; u: Usuario }
  | { tipo: 'eliminar'; u: Usuario }
  | { tipo: 'pin'; u: Usuario }
  | { tipo: 'password'; u: Usuario }
  | null

const pistaPin = (rol: Rol) => {
  const { min, max } = PIN_LARGO[rol]
  return min === max ? `${min} dígitos` : `${min} a ${max} dígitos`
}

export default function UsuariosPage() {
  const { me, error } = useMe()
  const [usuarios, setUsuarios] = useState<Usuario[] | null>(null)
  const [sedes, setSedes] = useState<SedeOpc[]>([])
  const [modal, setModal] = useState<Modal>(null)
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

  const puedeAdmin = me.perfil.rol === 'admin'

  async function accion(fn: () => Promise<unknown>, ok: string) {
    setAviso(null)
    try {
      await fn()
      setAviso(ok)
      setModal(null)
      await cargar()
    } catch (e) {
      setAviso(mensajeDeError(e))
    }
  }

  return (
    <Shell me={me} titulo="Usuarios">
      <Card>
        <CardHeader>
          <CardTitle>Usuarios</CardTitle>
          <CardDescription>
            Quiénes entran al panel y a las cajas. Al panel entran solo administradores y dueños,
            con email y contraseña; a las cajas, con PIN. El PIN viaja por HTTPS, se guarda cifrado
            y baja a las cajas en la próxima sincronización.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {aviso && <p className="text-sm">{aviso}</p>}
          <div>
            <Button size="sm" onClick={() => setModal({ tipo: 'nuevo' })}>
              Nuevo usuario
            </Button>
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
                    rolDePanel(u.rol)
                      ? u.email
                        ? `Panel: ${u.email}${u.tieneClave ? '' : ' (falta contraseña)'}`
                        : 'Panel: sin email'
                      : null,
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
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setModal({ tipo: 'editar', u })}>
                  Editar
                </Button>
                {rolDePanel(u.rol) && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setModal({ tipo: 'password', u })}
                  >
                    Contraseña
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => setModal({ tipo: 'pin', u })}>
                  PIN
                </Button>
                {u.id !== me.perfil.id && (
                  <>
                    <Button
                      size="sm"
                      variant={u.activo ? 'outline' : 'default'}
                      onClick={() =>
                        void accion(
                          () =>
                            api(`/api/usuarios/${u.id}/activo`, { body: { activo: !u.activo } }),
                          u.activo
                            ? `${u.nombre} quedó inactivo`
                            : `${u.nombre} está activo otra vez`,
                        )
                      }
                    >
                      {u.activo ? 'Desactivar' : 'Reactivar'}
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => setModal({ tipo: 'eliminar', u })}
                    >
                      Eliminar
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {(modal?.tipo === 'nuevo' || modal?.tipo === 'editar') && (
        <FormUsuario
          inicial={modal.tipo === 'editar' ? modal.u : null}
          sedes={sedes}
          puedeAdmin={puedeAdmin}
          onClose={() => setModal(null)}
          onGuardar={(body) =>
            void accion(
              () =>
                modal.tipo === 'editar'
                  ? api(`/api/usuarios/${modal.u.id}`, { method: 'PATCH', body })
                  : api('/api/usuarios', { body }),
              modal.tipo === 'editar'
                ? `Usuario ${body.nombre} actualizado`
                : `Usuario ${body.nombre} creado`,
            )
          }
        />
      )}

      {modal?.tipo === 'pin' && (
        <CambiarPin
          u={modal.u}
          onClose={() => setModal(null)}
          onGuardar={(body) =>
            void accion(
              () => api(`/api/usuarios/${modal.u.id}/pin`, { body }),
              `PIN de ${modal.u.nombre} actualizado`,
            )
          }
        />
      )}

      {modal?.tipo === 'password' && (
        <CambiarPassword
          u={modal.u}
          onClose={() => setModal(null)}
          onGuardar={(body) =>
            void accion(
              () => api(`/api/usuarios/${modal.u.id}/password`, { body }),
              `Contraseña de ${modal.u.nombre} actualizada`,
            )
          }
        />
      )}

      {modal?.tipo === 'eliminar' && (
        <Confirmar
          titulo={`Eliminar a ${modal.u.nombre}`}
          descripcion="Pierde el acceso al panel y a las cajas (en la próxima sincronización). Sus ventas y turnos quedan guardados."
          onClose={() => setModal(null)}
          onConfirmar={() =>
            void accion(
              () => api(`/api/usuarios/${modal.u.id}`, { method: 'DELETE' }),
              `${modal.u.nombre} eliminado`,
            )
          }
        />
      )}
    </Shell>
  )
}

interface FormBody {
  nombre: string
  rol: Rol
  sedes: string[]
  email: string
  password?: string
  pin?: string
  pinConfirmacion?: string
}

function FormUsuario({
  inicial,
  sedes,
  puedeAdmin,
  onGuardar,
  onClose,
}: {
  inicial: Usuario | null
  sedes: SedeOpc[]
  puedeAdmin: boolean
  onGuardar: (body: FormBody) => void
  onClose: () => void
}) {
  const esEdicion = !!inicial
  const [nombre, setNombre] = useState(inicial?.nombre ?? '')
  const [rol, setRol] = useState<Rol>(inicial?.rol ?? 'cajero')
  const [email, setEmail] = useState(inicial?.email ?? '')
  const [password, setPassword] = useState('')
  const [pin, setPin] = useState('')
  const [pin2, setPin2] = useState('')
  const [sedesSel, setSedesSel] = useState<string[]>(inicial?.sedes.map((s) => s.id) ?? [])

  const rolesOpc = ROLES.filter((r) => puedeAdmin || r !== 'admin')
  const esPanel = rolDePanel(rol)
  const necesitaSedes = !ROLES_TODAS_LAS_SEDES.includes(rol)
  const pinObligatorio = !!inicial && cambioRolRequierePin(inicial.rol, rol)

  function enviar(e: React.FormEvent) {
    e.preventDefault()
    const body: FormBody = { nombre: nombre.trim(), rol, sedes: sedesSel, email: email.trim() }
    if (!esEdicion) {
      body.password = password
      body.pin = pin
      body.pinConfirmacion = pin2
    } else if (pin || pin2) {
      body.pin = pin
      body.pinConfirmacion = pin2
    }
    onGuardar(body)
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{esEdicion ? `Editar ${inicial.nombre}` : 'Nuevo usuario'}</DialogTitle>
          <DialogDescription>Rol, acceso al panel (admin y dueño) y PIN de caja.</DialogDescription>
        </DialogHeader>
        <form id="form-usuario" className="flex flex-col gap-3" onSubmit={enviar}>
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
          </div>

          {esPanel && (
            <div className="grid gap-3 rounded-md border border-dashed p-3">
              <p className="text-xs text-muted-foreground">
                Para entrar al panel.{' '}
                {esEdicion && 'La contraseña se cambia con el botón «Contraseña».'}
              </p>
              <div className="grid gap-1">
                <Label htmlFor="nu-email">Email</Label>
                <Input
                  id="nu-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              {!esEdicion && (
                <div className="grid gap-1">
                  <Label htmlFor="nu-password">Contraseña (mínimo 12 caracteres)</Label>
                  <Input
                    id="nu-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
              )}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1">
              <Label htmlFor="nu-pin">
                PIN ({pistaPin(rol)})
                {esEdicion && !pinObligatorio ? ' — dejalo vacío para no cambiarlo' : ''}
              </Label>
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
                value={pin2}
                onChange={(e) => setPin2(e.target.value)}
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
                          e.target.checked
                            ? [...sedesSel, s.id]
                            : sedesSel.filter((x) => x !== s.id),
                        )
                      }
                    />
                    {s.nombre}
                  </label>
                ))}
              </div>
            </div>
          )}
        </form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form="form-usuario">
            {esEdicion ? 'Guardar' : 'Crear'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CambiarPin({
  u,
  onGuardar,
  onClose,
}: {
  u: Usuario
  onGuardar: (body: { pin: string; pinConfirmacion: string }) => void
  onClose: () => void
}) {
  const [pin, setPin] = useState('')
  const [pinConfirmacion, setConfirmacion] = useState('')
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>PIN de {u.nombre}</DialogTitle>
          <DialogDescription>Para entrar a la caja ({pistaPin(u.rol)}).</DialogDescription>
        </DialogHeader>
        <form
          id="form-pin"
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            onGuardar({ pin, pinConfirmacion })
          }}
        >
          <div className="grid gap-1">
            <Label htmlFor="pin-nuevo">PIN nuevo</Label>
            <Input
              id="pin-nuevo"
              inputMode="numeric"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              autoFocus
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="pin-rep">Repetir</Label>
            <Input
              id="pin-rep"
              inputMode="numeric"
              value={pinConfirmacion}
              onChange={(e) => setConfirmacion(e.target.value)}
            />
          </div>
        </form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form="form-pin">
            Guardar PIN
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CambiarPassword({
  u,
  onGuardar,
  onClose,
}: {
  u: Usuario
  onGuardar: (body: { password: string; passwordConfirmacion: string }) => void
  onClose: () => void
}) {
  const [password, setPassword] = useState('')
  const [passwordConfirmacion, setConfirmacion] = useState('')
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Contraseña de {u.nombre}</DialogTitle>
          <DialogDescription>
            Para entrar al panel. Mínimo 12 caracteres.{u.email ? ` Email: ${u.email}` : ''}
          </DialogDescription>
        </DialogHeader>
        <form
          id="form-password"
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            onGuardar({ password, passwordConfirmacion })
          }}
        >
          <div className="grid gap-1">
            <Label htmlFor="pwd-nueva">Contraseña nueva</Label>
            <Input
              id="pwd-nueva"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="pwd-rep">Repetir</Label>
            <Input
              id="pwd-rep"
              type="password"
              value={passwordConfirmacion}
              onChange={(e) => setConfirmacion(e.target.value)}
            />
          </div>
        </form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form="form-password">
            Guardar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Confirmar({
  titulo,
  descripcion,
  onConfirmar,
  onClose,
}: {
  titulo: string
  descripcion: string
  onConfirmar: () => void
  onClose: () => void
}) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>{descripcion}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="button" variant="destructive" onClick={onConfirmar}>
            Eliminar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
