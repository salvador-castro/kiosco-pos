import { formatRestante, PIN_LARGO, ROL_LABEL } from '@kiosco/shared'
import { Lock, UserRound } from 'lucide-react'
import { useState } from 'react'
import { PinPad } from '@/components/pin-pad'
import { Button } from '@/components/ui/button'
import type { PerfilSesion, ResultadoPin } from '@/db/repos/login'
import { usePinTerminal } from '@/hooks/use-pin-terminal'
import { cn } from '@/lib/utils'

interface SelectorPerfilProps {
  terminalId: string
  perfiles: PerfilSesion[]
  inicialId?: string | null
  intentar(perfilId: string, pin: string): Promise<ResultadoPin>
  onOk(perfil: PerfilSesion): void
  onCancelar?: () => void
}

/** User grid → PIN pad. Shared by the login screen and the authorization dialog. */
export function SelectorPerfil({
  terminalId,
  perfiles,
  inicialId,
  intentar,
  onOk,
  onCancelar,
}: SelectorPerfilProps) {
  const [seleccionId, setSeleccionId] = useState<string | null>(
    () =>
      perfiles.find((p) => p.id === inicialId)?.id ??
      (perfiles.length === 1 ? (perfiles[0]?.id ?? null) : null),
  )
  const { restanteMs, mensaje, enviando, enviar, limpiarMensaje } = usePinTerminal(
    terminalId,
    intentar,
  )
  const seleccion = perfiles.find((p) => p.id === seleccionId) ?? null

  const elegir = (id: string | null) => {
    setSeleccionId(id)
    limpiarMensaje()
  }

  const confirmar = async (pin: string) => {
    if (!seleccion) return
    const r = await enviar(seleccion.id, pin)
    if (r?.tipo === 'ok') onOk(r.perfil)
  }

  if (restanteMs !== null) {
    return (
      <div className="flex flex-col items-center gap-3 py-6 text-center" role="alert">
        <Lock className="size-10 text-destructive" />
        <p className="text-lg font-semibold">Caja bloqueada por intentos fallidos</p>
        <p className="text-5xl font-semibold tabular-nums">{formatRestante(restanteMs)}</p>
        <p className="max-w-xs text-sm text-muted-foreground">
          Esperá a que termine la cuenta regresiva para volver a ingresar un PIN.
        </p>
        {onCancelar && (
          <Button variant="outline" onClick={onCancelar}>
            Cancelar
          </Button>
        )}
      </div>
    )
  }

  if (!seleccion) {
    return (
      <div className="space-y-4">
        {perfiles.length === 0 ? (
          <p className="text-center text-muted-foreground">No hay usuarios habilitados.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {perfiles.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => elegir(p.id)}
                className="flex flex-col items-center gap-2 rounded-lg border bg-card p-4 text-card-foreground transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <span className="flex size-12 items-center justify-center rounded-full bg-muted">
                  <UserRound className="size-6 text-muted-foreground" />
                </span>
                <span className="font-medium">{p.nombre}</span>
                <span className="text-xs text-muted-foreground">{ROL_LABEL[p.rol]}</span>
              </button>
            ))}
          </div>
        )}
        {onCancelar && (
          <div className="flex justify-end">
            <Button variant="outline" onClick={onCancelar}>
              Cancelar
            </Button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="text-center">
        <p className="text-lg font-semibold">{seleccion.nombre}</p>
        <p className="text-sm text-muted-foreground">
          Ingresá tu PIN ({PIN_LARGO[seleccion.rol].min} a {PIN_LARGO[seleccion.rol].max} números)
        </p>
      </div>
      <PinPad
        key={seleccion.id}
        minLength={PIN_LARGO[seleccion.rol].min}
        maxLength={PIN_LARGO[seleccion.rol].max}
        onInput={limpiarMensaje}
        onSubmit={(pin) => void confirmar(pin)}
        onCancel={() => (perfiles.length > 1 ? elegir(null) : onCancelar?.())}
        disabled={enviando}
      />
      <p className={cn('min-h-5 text-center text-sm text-destructive')} role="alert">
        {mensaje}
      </p>
      {(perfiles.length > 1 || onCancelar) && (
        <Button
          variant="ghost"
          onClick={() => (perfiles.length > 1 ? elegir(null) : onCancelar?.())}
        >
          {perfiles.length > 1 ? 'Cambiar de usuario' : 'Cancelar'}
        </Button>
      )}
    </div>
  )
}
