import { puedeIntentarPin, type EstadoPinTerminal } from '@kiosco/shared'
import { useCallback, useEffect, useState } from 'react'
import { db } from '@/db/client'
import { estadoPinTerminal, type ResultadoPin } from '@/db/repos/login'

/**
 * PIN attempt state shared by the login screen and the manager authorization dialog:
 * the per-terminal lock (with a live countdown) and the message of the last attempt.
 */
export function usePinTerminal(
  terminalId: string,
  intentar: (perfilId: string, pin: string) => Promise<ResultadoPin>,
) {
  const [estado, setEstado] = useState<EstadoPinTerminal | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [mensaje, setMensaje] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  const refrescar = useCallback(
    () => estadoPinTerminal(db, terminalId).then(setEstado),
    [terminalId],
  )

  useEffect(() => {
    void refrescar()
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [refrescar])

  const bloqueo = estado ? puedeIntentarPin(estado, now) : null

  const enviar = async (perfilId: string, pin: string): Promise<ResultadoPin | null> => {
    if (enviando) return null
    setEnviando(true)
    try {
      const r = await intentar(perfilId, pin)
      await refrescar()
      setNow(Date.now())
      setMensaje(
        r.tipo === 'fallido'
          ? `PIN incorrecto. ${r.restantes === 1 ? 'Queda 1 intento' : `Quedan ${r.restantes} intentos`} antes de bloquear la caja.`
          : r.tipo === 'bloqueo'
            ? 'Demasiados intentos fallidos: la caja quedó bloqueada.'
            : null,
      )
      return r
    } catch (e) {
      setMensaje(`No se pudo verificar el PIN: ${String(e)}`)
      return null
    } finally {
      setEnviando(false)
    }
  }

  return {
    /** Remaining lock time in ms, or null if PINs can be entered. */
    restanteMs: bloqueo?.restanteMs ?? null,
    mensaje: bloqueo ? null : mensaje,
    enviando,
    enviar,
    limpiarMensaje: () => setMensaje(null),
  }
}
