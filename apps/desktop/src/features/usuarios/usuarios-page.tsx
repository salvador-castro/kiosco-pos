import { zodResolver } from '@hookform/resolvers/zod'
import {
  cambioRolRequierePin,
  PIN_LARGO,
  pinResetSchema,
  ROL_LABEL,
  ROLES,
  ROLES_TODAS_LAS_SEDES,
  usuarioAltaSchema,
  usuarioEdicionSchema,
  type Rol,
} from '@kiosco/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, Pencil, Plus, UserCheck, UserX } from 'lucide-react'
import { useState } from 'react'
import { Controller, useForm, useWatch, type Resolver } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { Campo } from '@/components/campo'
import { Confirmar } from '@/components/confirmar'
import { EstadoVacio, Pagina } from '@/components/pagina'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { db } from '@/db/client'
import { listarSedes } from '@/db/repos/sedes'
import {
  actualizarUsuario,
  crearUsuario,
  listarUsuarios,
  resetearPin,
  setUsuarioActivo,
  type Usuario,
} from '@/db/repos/usuarios'
import { useActor } from '@/hooks/use-actor'
import { mensajeError } from '@/lib/errores'
import { tauriPins } from '@/lib/pins'
import { useSesion } from '@/stores/sesion'

type Dialogo =
  | { tipo: 'alta' }
  | { tipo: 'editar'; usuario: Usuario }
  | { tipo: 'pin'; usuario: Usuario }
  | { tipo: 'activo'; usuario: Usuario }
  | null

export function UsuariosPage() {
  const actor = useActor()
  const [dialogo, setDialogo] = useState<Dialogo>(null)
  const queryClient = useQueryClient()
  const usuarios = useQuery({ queryKey: ['usuarios'], queryFn: () => listarUsuarios(db) })
  const sedes = useQuery({ queryKey: ['sedes'], queryFn: () => listarSedes(db) })
  const nombreSede = (id: string) => sedes.data?.find((s) => s.id === id)?.nombre ?? '¿?'
  const soyAdmin = useSesion((s) => s.perfil?.rol) === 'admin'

  const refrescar = () => {
    void queryClient.invalidateQueries({ queryKey: ['usuarios'] })
    void queryClient.invalidateQueries({ queryKey: ['perfiles'] })
  }
  const activo = useMutation({
    mutationFn: (u: Usuario) => setUsuarioActivo(db, actor, u.id, !u.activo),
    onSuccess: (_, u) => {
      toast.success(u.activo ? `${u.nombre} quedó desactivado` : `${u.nombre} quedó activo`)
      refrescar()
    },
    onError: (e) => toast.error(mensajeError(e)),
    onSettled: () => setDialogo(null),
  })

  return (
    <Pagina
      titulo="Usuarios"
      descripcion="Quiénes pueden usar la caja y con qué rol. Cada cambio queda registrado."
      acciones={
        <Button onClick={() => setDialogo({ tipo: 'alta' })}>
          <Plus /> Nuevo usuario
        </Button>
      }
    >
      {usuarios.isError ? (
        <EstadoVacio>
          No se pudieron cargar los usuarios: {mensajeError(usuarios.error)}
        </EstadoVacio>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nombre</TableHead>
                <TableHead>Rol</TableHead>
                <TableHead>Sedes</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead className="text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {usuarios.data?.map((u) => (
                <TableRow key={u.id} className={u.activo ? undefined : 'text-muted-foreground'}>
                  <TableCell className="font-medium">
                    {u.nombre}
                    {u.id === actor.perfilId && (
                      <span className="ml-2 text-xs text-muted-foreground">(vos)</span>
                    )}
                  </TableCell>
                  <TableCell>{ROL_LABEL[u.rol]}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {ROLES_TODAS_LAS_SEDES.includes(u.rol)
                      ? 'Todas'
                      : u.sedes.map(nombreSede).join(', ') || '—'}
                  </TableCell>
                  <TableCell>
                    {u.activo ? <Badge>Activo</Badge> : <Badge variant="secondary">Inactivo</Badge>}
                  </TableCell>
                  <TableCell className="space-x-1 text-right">
                    {u.rol === 'admin' && !soyAdmin ? (
                      <span className="text-xs text-muted-foreground">Solo un admin</span>
                    ) : (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setDialogo({ tipo: 'editar', usuario: u })}
                        >
                          <Pencil /> Editar
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setDialogo({ tipo: 'pin', usuario: u })}
                        >
                          <KeyRound /> PIN
                        </Button>
                        {u.id !== actor.perfilId && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDialogo({ tipo: 'activo', usuario: u })}
                          >
                            {u.activo ? <UserX /> : <UserCheck />}
                            {u.activo ? 'Desactivar' : 'Reactivar'}
                          </Button>
                        )}
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {dialogo?.tipo === 'alta' && (
        <UsuarioDialog onCerrar={() => setDialogo(null)} onGuardado={refrescar} />
      )}
      {dialogo?.tipo === 'editar' && (
        <UsuarioDialog
          usuario={dialogo.usuario}
          onCerrar={() => setDialogo(null)}
          onGuardado={refrescar}
        />
      )}
      {dialogo?.tipo === 'pin' && (
        <PinDialog usuario={dialogo.usuario} onCerrar={() => setDialogo(null)} />
      )}
      <Confirmar
        abierto={dialogo?.tipo === 'activo'}
        titulo={
          dialogo?.tipo === 'activo' && dialogo.usuario.activo
            ? `¿Desactivar a ${dialogo.usuario.nombre}?`
            : `¿Reactivar a ${dialogo?.tipo === 'activo' ? dialogo.usuario.nombre : ''}?`
        }
        descripcion={
          dialogo?.tipo === 'activo' && dialogo.usuario.activo
            ? 'No va a poder ingresar con su PIN hasta que lo reactives. Su historial se conserva.'
            : 'Va a poder volver a ingresar con su PIN.'
        }
        accion={dialogo?.tipo === 'activo' && dialogo.usuario.activo ? 'Desactivar' : 'Reactivar'}
        destructivo={dialogo?.tipo === 'activo' && dialogo.usuario.activo}
        onConfirmar={() => dialogo?.tipo === 'activo' && activo.mutate(dialogo.usuario)}
        onCerrar={() => setDialogo(null)}
      />
    </Pagina>
  )
}

// ---------------------------------------------------------------------------

const PIN_VACIO = { pin: '', pinConfirmacion: '' }

interface FormUsuario {
  nombre: string
  rol: Rol
  sedes: string[]
  pin: string
  pinConfirmacion: string
}

/** Alta (with PIN) or edición (PIN only when the new role needs a longer one). */
function UsuarioDialog({
  usuario,
  onCerrar,
  onGuardado,
}: {
  usuario?: Usuario
  onCerrar(): void
  onGuardado(): void
}) {
  const actor = useActor()
  const sesion = useSesion()
  const esAlta = !usuario
  const sedes = useQuery({ queryKey: ['sedes'], queryFn: () => listarSedes(db) })
  // Only an admin gives (or keeps editing) the admin role.
  const rolesPosibles = ROLES.filter((r) => r !== 'admin' || sesion.perfil?.rol === 'admin')
  const schema = esAlta
    ? usuarioAltaSchema
    : usuarioEdicionSchema
        .extend({ pin: z.string(), pinConfirmacion: z.string() })
        .superRefine((v, ctx) => {
          if (!cambioRolRequierePin(usuario.rol, v.rol)) return
          const r = pinResetSchema(v.rol).safeParse(v)
          for (const issue of r.error?.issues ?? []) {
            ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message })
          }
        })

  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormUsuario>({
    // Alta and edición schemas validate the same fields (sedes has a default in the schema,
    // so its input type is optional: the form always sends it).
    resolver: zodResolver(schema as typeof usuarioAltaSchema) as unknown as Resolver<FormUsuario>,
    defaultValues: {
      nombre: usuario?.nombre ?? '',
      rol: usuario?.rol ?? 'cajero',
      // A new user starts assigned to this caja's sede.
      sedes: usuario ? usuario.sedes : [actor.sedeId],
      ...PIN_VACIO,
    },
  })
  const rol = useWatch({ control, name: 'rol' })
  const pidePin = esAlta || cambioRolRequierePin(usuario.rol, rol)

  const guardar = handleSubmit(async (v) => {
    try {
      if (esAlta) {
        await crearUsuario(db, tauriPins, actor, v)
        toast.success(`Usuario ${v.nombre} creado`)
      } else {
        await actualizarUsuario(db, tauriPins, actor, usuario.id, {
          nombre: v.nombre,
          rol: v.rol,
          sedes: v.sedes,
          ...(pidePin ? { pin: { pin: v.pin, pinConfirmacion: v.pinConfirmacion } } : {}),
        })
        if (usuario.id === sesion.perfil?.id) {
          sesion.iniciar({ id: usuario.id, nombre: v.nombre.trim(), rol: v.rol })
        }
        toast.success('Cambios guardados')
      }
      onGuardado()
      onCerrar()
    } catch (e) {
      toast.error(mensajeError(e))
    }
  })

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{esAlta ? 'Nuevo usuario' : `Editar a ${usuario.nombre}`}</DialogTitle>
          <DialogDescription>
            Admin, dueño y encargado usan un PIN de 6 a 8 números; cajero, de 4 a 6. Sin repetidos
            ni secuencias. Admin y dueño entran en todas las sedes.
          </DialogDescription>
        </DialogHeader>
        <form id="usuario" noValidate onSubmit={(e) => void guardar(e)} className="space-y-4">
          <Campo id="nombre" label="Nombre" error={errors.nombre?.message}>
            <Input id="nombre" autoFocus {...register('nombre')} />
          </Campo>
          <Campo id="rol" label="Rol" error={errors.rol?.message}>
            <Controller
              control={control}
              name="rol"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="rol" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {rolesPosibles.map((r) => (
                      <SelectItem key={r} value={r}>
                        {ROL_LABEL[r]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </Campo>
          {!ROLES_TODAS_LAS_SEDES.includes(rol) && (
            <Campo id="sedes" label="Sedes donde puede entrar" error={errors.sedes?.message}>
              <Controller
                control={control}
                name="sedes"
                render={({ field }) => (
                  <div id="sedes" className="flex flex-wrap gap-1.5">
                    {sedes.data
                      ?.filter((s) => s.activa)
                      .map((s) => {
                        const marcada = field.value.includes(s.id)
                        return (
                          <Button
                            key={s.id}
                            type="button"
                            size="sm"
                            variant={marcada ? 'default' : 'outline'}
                            aria-pressed={marcada}
                            onClick={() =>
                              field.onChange(
                                marcada
                                  ? field.value.filter((x) => x !== s.id)
                                  : [...field.value, s.id],
                              )
                            }
                          >
                            {s.nombre}
                          </Button>
                        )
                      })}
                  </div>
                )}
              />
            </Campo>
          )}
          {pidePin && (
            <>
              {!esAlta && (
                <p className="text-sm text-muted-foreground">
                  El rol {ROL_LABEL[rol].toLowerCase()} necesita un PIN más largo: ingresá uno
                  nuevo.
                </p>
              )}
              <CamposPin rol={rol} register={register} errors={errors} />
            </>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>
            Cancelar
          </Button>
          <Button type="submit" form="usuario" disabled={isSubmitting}>
            {isSubmitting ? 'Guardando…' : 'Guardar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CamposPin({
  rol,
  register,
  errors,
}: {
  rol: Rol
  register: ReturnType<typeof useForm<{ pin: string; pinConfirmacion: string }>>['register']
  errors: { pin?: { message?: string }; pinConfirmacion?: { message?: string } }
}) {
  const props = {
    type: 'password',
    inputMode: 'numeric' as const,
    autoComplete: 'off',
    maxLength: PIN_LARGO[rol].max,
  }
  return (
    <div className="grid grid-cols-2 gap-4">
      <Campo
        id="pin"
        label={`PIN (${PIN_LARGO[rol].min} a ${PIN_LARGO[rol].max} números)`}
        error={errors.pin?.message}
      >
        <Input id="pin" {...props} {...register('pin')} />
      </Campo>
      <Campo id="pinConfirmacion" label="Repetí el PIN" error={errors.pinConfirmacion?.message}>
        <Input id="pinConfirmacion" {...props} {...register('pinConfirmacion')} />
      </Campo>
    </div>
  )
}

function PinDialog({ usuario, onCerrar }: { usuario: Usuario; onCerrar(): void }) {
  const actor = useActor()
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(pinResetSchema(usuario.rol)), defaultValues: PIN_VACIO })

  const guardar = handleSubmit(async (v) => {
    try {
      await resetearPin(db, tauriPins, actor, usuario.id, v)
      toast.success(`PIN de ${usuario.nombre} actualizado`)
      onCerrar()
    } catch (e) {
      toast.error(mensajeError(e))
    }
  })

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Nuevo PIN para {usuario.nombre}</DialogTitle>
          <DialogDescription>
            {ROL_LABEL[usuario.rol]}: entre {PIN_LARGO[usuario.rol].min} y{' '}
            {PIN_LARGO[usuario.rol].max} números, sin repetidos ni secuencias.
          </DialogDescription>
        </DialogHeader>
        <form id="pin-reset" noValidate onSubmit={(e) => void guardar(e)}>
          <CamposPin rol={usuario.rol} register={register} errors={errors} />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>
            Cancelar
          </Button>
          <Button type="submit" form="pin-reset" disabled={isSubmitting}>
            {isSubmitting ? 'Guardando…' : 'Cambiar PIN'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
