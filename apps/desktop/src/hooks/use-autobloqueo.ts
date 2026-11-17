import { useEffect, useRef } from 'react'

const EVENTOS_ACTIVIDAD = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const

/**
 * Locks the session with Ctrl+L, and after `minutos` without keyboard/mouse activity
 * (0 = never). Checks elapsed wall time, so it also locks after the PC wakes from sleep.
 */
export function useAutobloqueo(minutos: number, bloquear: () => void) {
  const ultimaActividad = useRef(0)
  const bloquearRef = useRef(bloquear)
  useEffect(() => {
    bloquearRef.current = bloquear
  })

  useEffect(() => {
    ultimaActividad.current = Date.now()
    const onActividad = () => {
      ultimaActividad.current = Date.now()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'l') {
        e.preventDefault()
        bloquearRef.current()
      }
    }
    for (const ev of EVENTOS_ACTIVIDAD) window.addEventListener(ev, onActividad, { passive: true })
    window.addEventListener('keydown', onKey)

    const limiteMs = minutos * 60_000
    const id =
      limiteMs > 0
        ? setInterval(() => {
            if (Date.now() - ultimaActividad.current >= limiteMs) bloquearRef.current()
          }, 5_000)
        : undefined

    return () => {
      for (const ev of EVENTOS_ACTIVIDAD) window.removeEventListener(ev, onActividad)
      window.removeEventListener('keydown', onKey)
      clearInterval(id)
    }
  }, [minutos])
}
