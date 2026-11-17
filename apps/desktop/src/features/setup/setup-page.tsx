import { zodResolver } from '@hookform/resolvers/zod'
import { CONDICIONES_IVA, PIN_LARGO, type CondicionIva } from '@kiosco/shared'
import { useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { useState } from 'react'
import { Controller, useForm, type FieldPath } from 'react-hook-form'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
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
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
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

const CONDICION_IVA_LABEL: Record<CondicionIva, string> = {
  monotributo: 'Monotributo',
  responsable_inscripto: 'Responsable Inscripto',
}

type CampoSetup = FieldPath<DatosSetupInput>

const PASOS: { titulo: string; descripcion: string; campos: CampoSetup[] }[] = [
  {
    titulo: 'Comercio',
    descripcion: 'Los datos fiscales del kiosco. Se usan en los tickets y, más adelante, en ARCA.',
    campos: [
      'comercio.razonSocial',
      'comercio.cuit',
      'comercio.condicionIva',
      'comercio.domicilio',
    ],
  },
  {
    titulo: 'Caja',
    descripcion: 'Identifica esta computadora. El número aparece en los tickets (T01-000123).',
    campos: ['terminal.nombre', 'terminal.numero'],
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
  const setTerminal = useSesion((s) => s.setTerminal)

  const form = useForm<DatosSetupInput, unknown, DatosSetup>({
    resolver: zodResolver(datosSetupSchema),
    mode: 'onTouched',
    defaultValues: {
      comercio: { razonSocial: '', cuit: '', condicionIva: 'monotributo', domicilio: '' },
      terminal: { nombre: 'Caja 1', numero: 1 },
      admin: { nombre: '', pin: '', pinConfirmacion: '' },
    },
  })
  const {
    register,
    control,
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
      setTerminal(r.terminal)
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
                <Campo id="razonSocial" label="Razón social" error={error('comercio.razonSocial')}>
                  <Input id="razonSocial" autoFocus {...register('comercio.razonSocial')} />
                </Campo>
                <Campo id="cuit" label="CUIT" error={error('comercio.cuit')}>
                  <Input
                    id="cuit"
                    inputMode="numeric"
                    placeholder="20-12345678-3"
                    {...register('comercio.cuit')}
                  />
                </Campo>
                <Campo id="condicionIva" label="Condición frente al IVA">
                  <Controller
                    control={control}
                    name="comercio.condicionIva"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id="condicionIva" className="w-full">
                          <SelectValue />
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
                <Campo
                  id="domicilio"
                  label="Domicilio (opcional)"
                  error={error('comercio.domicilio')}
                >
                  <Input id="domicilio" {...register('comercio.domicilio')} />
                </Campo>
              </>
            )}

            {paso === 1 && (
              <>
                <Campo
                  id="terminalNombre"
                  label="Nombre de la caja"
                  error={error('terminal.nombre')}
                >
                  <Input id="terminalNombre" autoFocus {...register('terminal.nombre')} />
                </Campo>
                <Campo id="terminalNumero" label="Número" error={error('terminal.numero')}>
                  <Input
                    id="terminalNumero"
                    type="number"
                    min={1}
                    max={99}
                    className="w-24"
                    {...register('terminal.numero')}
                  />
                </Campo>
              </>
            )}

            {paso === 2 && (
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

function Campo({
  id,
  label,
  error,
  children,
}: {
  id: string
  label: string
  error?: string | undefined
  children: React.ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
