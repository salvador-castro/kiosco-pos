import { zodResolver } from '@hookform/resolvers/zod'
import {
  cajaSchema,
  CONDICION_IVA_LABEL,
  CONDICIONES_IVA,
  formatCuit,
  sedeSchema,
  type CajaInput,
  type SedeInput,
} from '@kiosco/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link2, MonitorSmartphone, Pencil, Plus } from 'lucide-react'
import { useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import type { z } from 'zod'
import { Campo } from '@/components/campo'
import { Confirmar } from '@/components/confirmar'
import { EstadoVacio, Pagina } from '@/components/pagina'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { db } from '@/db/client'
import { cajaLocal } from '@/db/repos/comercio'
import {
  actualizarCaja,
  actualizarSede,
  crearCaja,
  crearSede,
  listarSedes,
  vincularEstaPC,
  type SedeConCajas,
} from '@/db/repos/sedes'
import { useActor, usePuede } from '@/hooks/use-actor'
import { mensajeError } from '@/lib/errores'
import { useSesion } from '@/stores/sesion'

type Dialogo =
  | { tipo: 'sede'; sede?: SedeConCajas }
  | { tipo: 'caja'; sedeId: string; caja?: SedeConCajas['cajas'][number] }
  | { tipo: 'vincular'; sede: SedeConCajas; caja: SedeConCajas['cajas'][number] }
  | null

export function SedesPage() {
  const actor = useActor()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { caja: estaCaja, setCaja, bloquear } = useSesion()
  const puedeVincular = usePuede('caja.vincular')
  const [dialogo, setDialogo] = useState<Dialogo>(null)
  const sedes = useQuery({ queryKey: ['sedes'], queryFn: () => listarSedes(db) })
  const refrescar = () => void queryClient.invalidateQueries({ queryKey: ['sedes'] })

  const vincular = async (cajaId: string) => {
    try {
      await vincularEstaPC(db, actor, cajaId)
      setCaja(await cajaLocal(db))
      await queryClient.invalidateQueries()
      // The user list and PIN lock belong to the new caja/sede: log in again there.
      bloquear()
      toast.success('PC revinculada: ingresá de nuevo')
      void navigate('/login', { replace: true })
    } catch (e) {
      toast.error(mensajeError(e))
    } finally {
      setDialogo(null)
    }
  }

  return (
    <Pagina
      titulo="Sedes y cajas"
      descripcion={
        estaCaja ? `Esta PC es ${estaCaja.sede.nombre} · ${estaCaja.nombre}.` : undefined
      }
      acciones={
        <Button onClick={() => setDialogo({ tipo: 'sede' })}>
          <Plus /> Nueva sede
        </Button>
      }
    >
      {sedes.isError ? (
        <EstadoVacio>No se pudieron cargar las sedes: {mensajeError(sedes.error)}</EstadoVacio>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {sedes.data?.map((s) => (
            <Card key={s.id} className={s.activa ? undefined : 'opacity-60'}>
              <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    {s.nombre} <Badge variant="outline">{s.codigo}</Badge>
                    {!s.activa && <Badge variant="secondary">Inactiva</Badge>}
                  </CardTitle>
                  <CardDescription>{s.domicilio ?? 'Sin domicilio'}</CardDescription>
                  <CardDescription>
                    {s.cuit
                      ? `${s.razonSocial} · CUIT ${formatCuit(s.cuit)}${s.puntoVenta ? ` · PV ${s.puntoVenta}` : ''}`
                      : 'Datos fiscales del comercio'}
                  </CardDescription>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDialogo({ tipo: 'sede', sede: s })}
                >
                  <Pencil /> Editar
                </Button>
              </CardHeader>
              <CardContent className="space-y-2">
                {s.cajas.length === 0 && (
                  <p className="text-sm text-muted-foreground">Sin cajas todavía.</p>
                )}
                {s.cajas.map((c) => {
                  const esEsta = c.id === estaCaja?.id
                  return (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
                    >
                      <span className="flex items-center gap-2">
                        <span className="font-mono text-xs text-muted-foreground">
                          C{String(c.numero).padStart(2, '0')}
                        </span>
                        {c.nombre}
                        {esEsta && (
                          <Badge>
                            <MonitorSmartphone /> Esta PC
                          </Badge>
                        )}
                      </span>
                      <span className="flex gap-1">
                        {puedeVincular && !esEsta && s.activa && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDialogo({ tipo: 'vincular', sede: s, caja: c })}
                          >
                            <Link2 /> Vincular esta PC
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Editar ${c.nombre}`}
                          onClick={() => setDialogo({ tipo: 'caja', sedeId: s.id, caja: c })}
                        >
                          <Pencil />
                        </Button>
                      </span>
                    </div>
                  )
                })}
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => setDialogo({ tipo: 'caja', sedeId: s.id })}
                >
                  <Plus /> Nueva caja
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {dialogo?.tipo === 'sede' && (
        <SedeDialog sede={dialogo.sede} onCerrar={() => setDialogo(null)} onGuardado={refrescar} />
      )}
      {dialogo?.tipo === 'caja' && (
        <CajaDialog
          sedeId={dialogo.sedeId}
          caja={dialogo.caja}
          onCerrar={() => setDialogo(null)}
          onGuardado={refrescar}
        />
      )}
      <Confirmar
        abierto={dialogo?.tipo === 'vincular'}
        titulo={
          dialogo?.tipo === 'vincular'
            ? `¿Convertir esta PC en ${dialogo.sede.nombre} · ${dialogo.caja.nombre}?`
            : ''
        }
        descripcion="Hace falta que no haya un turno abierto ni una venta en curso. Las ventas nuevas se numeran como esa caja y la sesión se cierra para ingresar en la sede nueva. Queda registrado."
        accion="Revincular"
        onConfirmar={() => dialogo?.tipo === 'vincular' && void vincular(dialogo.caja.id)}
        onCerrar={() => setDialogo(null)}
      />
    </Pagina>
  )
}

function SedeDialog({
  sede,
  onCerrar,
  onGuardado,
}: {
  sede?: SedeConCajas | undefined
  onCerrar(): void
  onGuardado(): void
}) {
  const actor = useActor()
  const [activa, setActiva] = useState(sede?.activa ?? true)
  const {
    register,
    handleSubmit,
    getValues,
    setValue,
    control,
    formState: { errors, isSubmitting },
  } = useForm<SedeInput, unknown, z.output<typeof sedeSchema>>({
    resolver: zodResolver(sedeSchema),
    defaultValues: {
      nombre: sede?.nombre ?? '',
      codigo: sede?.codigo ?? '',
      domicilio: sede?.domicilio ?? '',
      razonSocial: sede?.razonSocial ?? '',
      cuit: sede?.cuit ? formatCuit(sede.cuit) : '',
      condicionIva: sede?.condicionIva ?? '',
      inicioActividades: sede?.inicioActividades ?? '',
      puntoVenta: sede?.puntoVenta ? String(sede.puntoVenta) : '',
    },
  })

  const guardar = handleSubmit(async () => {
    try {
      if (sede) await actualizarSede(db, actor, sede.id, { ...getValues(), activa })
      else await crearSede(db, actor, getValues())
      onGuardado()
      onCerrar()
    } catch (e) {
      toast.error(mensajeError(e))
    }
  })

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{sede ? `Editar ${sede.nombre}` : 'Nueva sede'}</DialogTitle>
        </DialogHeader>
        <form id="sede" noValidate onSubmit={(e) => void guardar(e)} className="space-y-4">
          <div className="grid grid-cols-[1fr_7rem] gap-4">
            <Campo id="nombre" label="Nombre" error={errors.nombre?.message}>
              <Input id="nombre" autoFocus {...register('nombre')} />
            </Campo>
            <Campo id="codigo" label="Código" error={errors.codigo?.message}>
              <Input id="codigo" maxLength={4} className="uppercase" {...register('codigo')} />
            </Campo>
          </div>
          <Campo id="domicilio" label="Domicilio" error={errors.domicilio?.message}>
            <Input id="domicilio" {...register('domicilio')} />
          </Campo>
          <fieldset className="space-y-4 rounded-md border p-4">
            <legend className="px-1 text-sm font-medium">Datos fiscales</legend>
            <p className="text-sm text-muted-foreground">
              Completalos si esta sede factura con su propio CUIT. Si los dejás vacíos, los tickets
              salen con los datos del comercio.
            </p>
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto p-0"
              onClick={() => {
                for (const campo of [
                  'razonSocial',
                  'cuit',
                  'condicionIva',
                  'inicioActividades',
                  'puntoVenta',
                ] as const) {
                  setValue(campo, '', { shouldDirty: true })
                }
              }}
            >
              Usar los del comercio
            </Button>
            <Campo id="razonSocial" label="Razón social" error={errors.razonSocial?.message}>
              <Input id="razonSocial" {...register('razonSocial')} />
            </Campo>
            <div className="grid grid-cols-2 gap-4">
              <Campo id="cuit" label="CUIT" error={errors.cuit?.message}>
                <Input
                  id="cuit"
                  inputMode="numeric"
                  placeholder="20-12345678-9"
                  {...register('cuit')}
                />
              </Campo>
              <Campo id="condicionIva" label="Condición IVA" error={errors.condicionIva?.message}>
                <Controller
                  control={control}
                  name="condicionIva"
                  render={({ field }) => (
                    <Select value={field.value ?? ''} onValueChange={field.onChange}>
                      <SelectTrigger id="condicionIva" className="w-full">
                        <SelectValue placeholder="Elegí una" />
                      </SelectTrigger>
                      <SelectContent>
                        {CONDICIONES_IVA.map((c) => (
                          <SelectItem key={c} value={c}>
                            {CONDICION_IVA_LABEL[c]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </Campo>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Campo
                id="inicioActividades"
                label="Inicio de actividades"
                error={errors.inicioActividades?.message}
              >
                <Input id="inicioActividades" type="date" {...register('inicioActividades')} />
              </Campo>
              <Campo
                id="puntoVenta"
                label="Punto de venta ARCA"
                ayuda="El de tipo web services (RECE)"
                error={errors.puntoVenta?.message}
              >
                <Input id="puntoVenta" inputMode="numeric" {...register('puntoVenta')} />
              </Campo>
            </div>
          </fieldset>
          {sede && (
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="activa">Sede activa</Label>
              <Switch id="activa" checked={activa} onCheckedChange={setActiva} />
            </div>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>
            Cancelar
          </Button>
          <Button type="submit" form="sede" disabled={isSubmitting}>
            Guardar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CajaDialog({
  sedeId,
  caja,
  onCerrar,
  onGuardado,
}: {
  sedeId: string
  caja?: SedeConCajas['cajas'][number] | undefined
  onCerrar(): void
  onGuardado(): void
}) {
  const actor = useActor()
  const {
    register,
    handleSubmit,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<CajaInput, unknown, z.output<typeof cajaSchema>>({
    resolver: zodResolver(cajaSchema),
    defaultValues: { nombre: caja?.nombre ?? '', numero: caja?.numero },
  })

  const guardar = handleSubmit(async () => {
    try {
      if (caja) await actualizarCaja(db, actor, caja.id, getValues())
      else await crearCaja(db, actor, sedeId, getValues())
      onGuardado()
      onCerrar()
    } catch (e) {
      toast.error(mensajeError(e))
    }
  })

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{caja ? `Editar ${caja.nombre}` : 'Nueva caja'}</DialogTitle>
        </DialogHeader>
        <form id="caja" noValidate onSubmit={(e) => void guardar(e)} className="space-y-4">
          <Campo id="nombre" label="Nombre" error={errors.nombre?.message}>
            <Input id="nombre" autoFocus placeholder="Caja 3" {...register('nombre')} />
          </Campo>
          <Campo id="numero" label="Número (único en la sede)" error={errors.numero?.message}>
            <Input
              id="numero"
              type="number"
              min={1}
              max={99}
              className="w-24"
              {...register('numero')}
            />
          </Campo>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>
            Cancelar
          </Button>
          <Button type="submit" form="caja" disabled={isSubmitting}>
            Guardar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
