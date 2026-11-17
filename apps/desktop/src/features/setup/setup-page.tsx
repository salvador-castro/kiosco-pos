import { zodResolver } from '@hookform/resolvers/zod'
import { PIN_LARGO } from '@kiosco/shared'
import { useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { useState } from 'react'
import { useForm, type FieldPath } from 'react-hook-form'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Campo } from '@/components/campo'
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
import {
  crearComercioInicial,
  datosSetupSchema,
  type DatosSetup,
  type DatosSetupInput,
} from '@/db/repos/comercio'
import { tauriPins } from '@/lib/pins'
import { cn } from '@/lib/utils'
import { useSesion } from '@/stores/sesion'

type CampoSetup = FieldPath<DatosSetupInput>

const PASOS: { titulo: string; descripcion: string; campos: CampoSetup[] }[] = [
  {
    titulo: 'Comercio',
    descripcion:
      'El nombre que aparece en los tickets. Los datos fiscales (CUIT, condición frente al IVA, punto de venta) los configura el administrador más adelante, junto con ARCA.',
    campos: ['comercio.nombre'],
  },
  {
    titulo: 'Sede',
    descripcion:
      'El local donde está esta computadora. Después se pueden agregar más sedes. El código corto identifica los tickets de la sede (CAM-C03-000123).',
    campos: ['sede.nombre', 'sede.codigo', 'sede.domicilio'],
  },
  {
    titulo: 'Caja',
    descripcion:
      'Esta computadora es una caja de la sede. El número aparece en los tickets (CAM-C03-000123).',
    campos: ['caja.nombre', 'caja.numero'],
  },
  {
    titulo: 'Administrador',
    descripcion: `Tu usuario. El PIN de administrador tiene entre ${PIN_LARGO.admin.min} y ${PIN_LARGO.admin.max} números, sin repetidos ni secuencias.`,
    campos: ['admin.nombre', 'admin.pin', 'admin.pinConfirmacion'],
  },
]

export function SetupPage() {
  const [paso, setPaso] = useState(0)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const setCaja = useSesion((s) => s.setCaja)

  const form = useForm<DatosSetupInput, unknown, DatosSetup>({
    resolver: zodResolver(datosSetupSchema),
    mode: 'onTouched',
    defaultValues: {
      comercio: { nombre: '' },
      sede: { nombre: '', codigo: '', domicilio: '' },
      caja: { nombre: 'Caja 1', numero: 1 },
      admin: { nombre: '', pin: '', pinConfirmacion: '' },
    },
  })
  const {
    register,
    trigger,
    getValues,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = form

  const actual = PASOS[paso] ?? PASOS[0]
  const ultimo = paso === PASOS.length - 1

  const siguiente = async () => {
    if (await trigger(actual?.campos, { shouldFocus: true })) setPaso((p) => p + 1)
  }

  const finalizar = handleSubmit(async () => {
    try {
      // The repository re-validates the raw input (it's the source of truth).
      const r = await crearComercioInicial(db, tauriPins, getValues())
      setCaja(r.caja)
      await queryClient.invalidateQueries()
      toast.success('Listo: ya podés ingresar con tu PIN')
      void navigate('/login', { replace: true })
    } catch (e) {
      toast.error(`No se pudo guardar la configuración: ${String(e)}`)
    }
  })

  const error = (campo: CampoSetup) => {
    const [grupo, nombre] = campo.split('.') as [keyof typeof errors, string]
    const e = (errors[grupo] as Record<string, { message?: string }> | undefined)?.[nombre]
    return e?.message
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <ol className="mb-2 flex items-center gap-2 text-xs" aria-label="Pasos">
            {PASOS.map((p, i) => (
              <li key={p.titulo} className="flex items-center gap-2">
                <span
                  className={cn(
                    'flex size-6 items-center justify-center rounded-full border font-medium',
                    i < paso && 'border-primary bg-primary text-primary-foreground',
                    i === paso && 'border-primary text-foreground',
                    i > paso && 'text-muted-foreground',
                  )}
                  aria-current={i === paso ? 'step' : undefined}
                >
                  {i < paso ? <Check className="size-3.5" /> : i + 1}
                </span>
                <span className={cn(i === paso ? 'font-medium' : 'text-muted-foreground')}>
                  {p.titulo}
                </span>
                {i < PASOS.length - 1 && <span className="h-px w-6 bg-border" />}
              </li>
            ))}
          </ol>
          <CardTitle>Configuración inicial</CardTitle>
          <CardDescription>{actual?.descripcion}</CardDescription>
        </CardHeader>

        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void (ultimo ? finalizar() : siguiente())
          }}
        >
          <CardContent className="space-y-4">
            {paso === 0 && (
              <>
                <Campo
                  id="comercioNombre"
                  label="Nombre del comercio"
                  error={error('comercio.nombre')}
                >
                  <Input id="comercioNombre" autoFocus {...register('comercio.nombre')} />
                </Campo>
              </>
            )}

            {paso === 1 && (
              <>
                <div className="grid grid-cols-[1fr_8rem] gap-4">
                  <Campo id="sedeNombre" label="Nombre de la sede" error={error('sede.nombre')}>
                    <Input
                      id="sedeNombre"
                      autoFocus
                      placeholder="Campus"
                      {...register('sede.nombre')}
                    />
                  </Campo>
                  <Campo id="sedeCodigo" label="Código" error={error('sede.codigo')}>
                    <Input
                      id="sedeCodigo"
                      placeholder="CAM"
                      maxLength={4}
                      className="uppercase"
                      {...register('sede.codigo')}
                    />
                  </Campo>
                </div>
                <Campo
                  id="sedeDomicilio"
                  label="Domicilio (opcional)"
                  error={error('sede.domicilio')}
                >
                  <Input id="sedeDomicilio" {...register('sede.domicilio')} />
                </Campo>
              </>
            )}

            {paso === 2 && (
              <>
                <Campo id="cajaNombre" label="Nombre de la caja" error={error('caja.nombre')}>
                  <Input id="cajaNombre" autoFocus {...register('caja.nombre')} />
                </Campo>
                <Campo id="cajaNumero" label="Número" error={error('caja.numero')}>
                  <Input
                    id="cajaNumero"
                    type="number"
                    min={1}
                    max={99}
                    className="w-24"
                    {...register('caja.numero')}
                  />
                </Campo>
              </>
            )}

            {paso === 3 && (
              <>
                <Campo id="adminNombre" label="Tu nombre" error={error('admin.nombre')}>
                  <Input id="adminNombre" autoFocus {...register('admin.nombre')} />
                </Campo>
                <div className="grid grid-cols-2 gap-4">
                  <Campo id="pin" label="PIN" error={error('admin.pin')}>
                    <Input
                      id="pin"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={PIN_LARGO.admin.max}
                      {...register('admin.pin')}
                    />
                  </Campo>
                  <Campo
                    id="pinConfirmacion"
                    label="Repetí el PIN"
                    error={error('admin.pinConfirmacion')}
                  >
                    <Input
                      id="pinConfirmacion"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={PIN_LARGO.admin.max}
                      {...register('admin.pinConfirmacion')}
                    />
                  </Campo>
                </div>
              </>
            )}
          </CardContent>

          <CardFooter className="mt-6 flex justify-between">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setPaso((p) => p - 1)}
              disabled={paso === 0 || isSubmitting}
            >
              Atrás
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {ultimo ? (isSubmitting ? 'Guardando…' : 'Finalizar') : 'Siguiente'}
            </Button>
          </CardFooter>
        </form>
      </Card>
    </div>
  )
}
