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
import { Pencil, Power, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMe } from '@/components/panel/encabezado'
import { Shell } from '@/components/panel/shell'
import { BotonIcono, Campo, Filtro, Select, Tabla, Td, Th } from '@/components/panel/ui'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/cliente'
import { avisarError, avisarExito } from '@/lib/toast'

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

type Estado = 'todos' | 'activos' | 'inactivos'

const pistaPin = (rol: Rol) => {
  const { min, max } = PIN_LARGO[rol]
  return min === max ? `${min} dígitos` : `${min} a ${max} dígitos`
}

/** Case- and accent-insensitive text, for the name search. */
const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

const sedeTexto = (u: Usuario) =>
  u.todasLasSedes ? 'Todas' : u.sedes.map((s) => s.nombre).join(', ') || 'Sin sede'

export default function UsuariosPage() {
  const { me, error } = useMe()
  const [usuarios, setUsuarios] = useState<Usuario[] | null>(null)
  const [sedes, setSedes] = useState<SedeOpc[]>([])
  const [modal, setModal] = useState<Modal>(null)

  // Filters (collapsed by default).
  const [q, setQ] = useState('')
  const [fRol, setFRol] = useState<'' | Rol>('')
  const [fSede, setFSede] = useState('')
  const [fEstado, setFEstado] = useState<Estado>('todos')

  const cargar = useCallback(async () => {
    try {
      setUsuarios((await api<{ usuarios: Usuario[] }>('/api/usuarios')).usuarios)
    } catch (e) {
      avisarError(e)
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

  const filtrados = useMemo(() => {
    if (!usuarios) return null
    const texto = norm(q.trim())
    return usuarios.filter((u) => {
      if (texto && !norm(u.nombre).includes(texto)) return false
      if (fRol && u.rol !== fRol) return false
      if (fSede && !(u.todasLasSedes || u.sedes.some((s) => s.id === fSede))) return false
      if (fEstado === 'activos' && !u.activo) return false
      if (fEstado === 'inactivos' && u.activo) return false
      return true
    })
  }, [usuarios, q, fRol, fSede, fEstado])

  if (error)
    return (
      <p className="p-6 text-muted-foreground">
        No se pudo cargar la página. Actualizá e intentá de nuevo.
      </p>
    )
  if (!me) return <p className="p-6 text-muted-foreground">Cargando…</p>

  const puedeAdmin = me.perfil.rol === 'admin'
  const activos = [q.trim() !== '', fRol !== '', fSede !== '', fEstado !== 'todos'].filter(
    Boolean,
  ).length

  const limpiar = () => {
    setQ('')
    setFRol('')
    setFSede('')
    setFEstado('todos')
  }

  async function accion(fn: () => Promise<unknown>, ok: string) {
    try {
      await fn()
      setModal(null)
      await cargar()
      avisarExito(ok)
    } catch (e) {
      avisarError(e)
    }
  }

  return (
    <Shell
      me={me}
      titulo="Usuarios"
      accion={<Button onClick={() => setModal({ tipo: 'nuevo' })}>Nuevo usuario</Button>}
    >
      <Filtro activos={activos}>
        <Campo label="Nombre" htmlFor="f-nombre">
          <Input
            id="f-nombre"
            placeholder="Buscar por nombre"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </Campo>
        <Campo label="Rol" htmlFor="f-rol">
          <Select id="f-rol" value={fRol} onChange={(e) => setFRol(e.target.value as '' | Rol)}>
            <option value="">Todos</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROL_LABEL[r]}
              </option>
            ))}
          </Select>
        </Campo>
        <Campo label="Sede" htmlFor="f-sede">
          <Select id="f-sede" value={fSede} onChange={(e) => setFSede(e.target.value)}>
            <option value="">Todas</option>
            {sedes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nombre}
              </option>
            ))}
          </Select>
        </Campo>
        <Campo label="Estado" htmlFor="f-estado">
          <Select
            id="f-estado"
            value={fEstado}
            onChange={(e) => setFEstado(e.target.value as Estado)}
          >
            <option value="todos">Todos</option>
            <option value="activos">Activos</option>
            <option value="inactivos">Inactivos</option>
          </Select>
        </Campo>
        <Button type="button" variant="ghost" onClick={limpiar}>
          Limpiar
        </Button>
      </Filtro>

      <Tabla>
        <thead>
          <tr>
            <Th>Nombre</Th>
            <Th className="hidden sm:table-cell">Rol</Th>
            <Th className="hidden sm:table-cell">Sede</Th>
            <Th className="text-right">Acción</Th>
          </tr>
        </thead>
        <tbody>
          {filtrados?.map((u) => {
            const esYo = u.id === me.perfil.id
            return (
              <tr key={u.id} className={u.activo ? '' : 'text-muted-foreground'}>
                <Td className="font-medium">
                  {u.nombre}
                  {!u.activo && (
                    <span className="ml-2 text-note font-normal text-muted-foreground">
                      Inactivo
                    </span>
                  )}
                  {esYo && (
                    <span className="ml-2 text-note font-normal text-muted-foreground">(vos)</span>
                  )}
                  <span className="block text-note font-normal text-muted-foreground sm:hidden">
                    {ROL_LABEL[u.rol]} · {sedeTexto(u)}
                  </span>
                </Td>
                <Td className="hidden sm:table-cell">{ROL_LABEL[u.rol]}</Td>
                <Td className="hidden sm:table-cell">{sedeTexto(u)}</Td>
                <Td>
                  <div className="flex items-center justify-end">
                    <BotonIcono etiqueta="Editar" onClick={() => setModal({ tipo: 'editar', u })}>
                      <Pencil className="size-5" />
                    </BotonIcono>
                    {!esYo && (
                      <>
                        <BotonIcono
                          etiqueta={u.activo ? 'Desactivar' : 'Activar'}
                          onClick={() =>
                            void accion(
                              () =>
                                api(`/api/usuarios/${u.id}/activo`, {
                                  body: { activo: !u.activo },
                                }),
                              u.activo
                                ? `${u.nombre} quedó inactivo`
                                : `${u.nombre} está activo otra vez`,
                            )
                          }
                        >
                          <Power className="size-5" />
                        </BotonIcono>
                        <BotonIcono
                          etiqueta="Eliminar"
                          onClick={() => setModal({ tipo: 'eliminar', u })}
                        >
                          <Trash2 className="size-5" />
                        </BotonIcono>
                      </>
                    )}
                  </div>
                </Td>
              </tr>
            )
          })}
        </tbody>
      </Tabla>
      {filtrados && filtrados.length === 0 && (
        <p className="text-muted-foreground">No hay usuarios que coincidan.</p>
      )}

      {(modal?.tipo === 'nuevo' || modal?.tipo === 'editar') && (
        <FormUsuario
          inicial={modal.tipo === 'editar' ? modal.u : null}
          sedes={sedes}
          puedeAdmin={puedeAdmin}
          onClose={() => setModal(null)}
          onCambiarPassword={(u) => setModal({ tipo: 'password', u })}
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
          descripcion={`${modal.u.nombre} pierde el acceso al panel y a las cajas (en la próxima sincronización). Sus ventas y turnos quedan guardados.`}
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
  onCambiarPassword,
  onClose,
}: {
  inicial: Usuario | null
  sedes: SedeOpc[]
  puedeAdmin: boolean
  onGuardar: (body: FormBody) => void
  onCambiarPassword: (u: Usuario) => void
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
        </DialogHeader>
        <form id="form-usuario" className="flex flex-col gap-4" onSubmit={enviar}>
          <Campo label="Nombre" htmlFor="nu-nombre">
            <Input
              id="nu-nombre"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              autoFocus
            />
          </Campo>
          <Campo label="Rol" htmlFor="nu-rol">
            <Select id="nu-rol" value={rol} onChange={(e) => setRol(e.target.value as Rol)}>
              {rolesOpc.map((r) => (
                <option key={r} value={r}>
                  {ROL_LABEL[r]}
                </option>
              ))}
            </Select>
          </Campo>

          {necesitaSedes && (
            <Campo label="Sede">
              <div className="flex flex-wrap gap-4">
                {sedes.map((s) => (
                  <label key={s.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="size-4"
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
            </Campo>
          )}

          {esPanel && (
            <Campo label="Email" htmlFor="nu-email">
              <Input
                id="nu-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Campo>
          )}
          {esPanel && !esEdicion && (
            <Campo label="Contraseña (mínimo 12 caracteres)" htmlFor="nu-password">
              <Input
                id="nu-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Campo>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Campo
              label={`PIN (${pistaPin(rol)})${esEdicion && !pinObligatorio ? ' — opcional' : ''}`}
              htmlFor="nu-pin"
            >
              <Input
                id="nu-pin"
                inputMode="numeric"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
            </Campo>
            <Campo label="Repetir PIN" htmlFor="nu-pin2">
              <Input
                id="nu-pin2"
                inputMode="numeric"
                value={pin2}
                onChange={(e) => setPin2(e.target.value)}
              />
            </Campo>
          </div>

          {esEdicion && esPanel && (
            <Button type="button" variant="outline" onClick={() => onCambiarPassword(inicial)}>
              Cambiar contraseña
            </Button>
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
        </DialogHeader>
        <form
          id="form-pin"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            onGuardar({ pin, pinConfirmacion })
          }}
        >
          <Campo label={`PIN nuevo (${pistaPin(u.rol)})`} htmlFor="pin-nuevo">
            <Input
              id="pin-nuevo"
              inputMode="numeric"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              autoFocus
            />
          </Campo>
          <Campo label="Repetir" htmlFor="pin-rep">
            <Input
              id="pin-rep"
              inputMode="numeric"
              value={pinConfirmacion}
              onChange={(e) => setConfirmacion(e.target.value)}
            />
          </Campo>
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
        </DialogHeader>
        <form
          id="form-password"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            onGuardar({ password, passwordConfirmacion })
          }}
        >
          <Campo label="Contraseña nueva (mínimo 12 caracteres)" htmlFor="pwd-nueva">
            <Input
              id="pwd-nueva"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
            />
          </Campo>
          <Campo label="Repetir" htmlFor="pwd-rep">
            <Input
              id="pwd-rep"
              type="password"
              value={passwordConfirmacion}
              onChange={(e) => setConfirmacion(e.target.value)}
            />
          </Campo>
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
        </DialogHeader>
        <p className="text-muted-foreground">{descripcion}</p>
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
