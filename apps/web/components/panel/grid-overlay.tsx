'use client'

import { useEffect, useState } from 'react'

const DEV = process.env.NODE_ENV !== 'production'

/** True while the event target is a field where "g" should type a letter, not toggle. */
function escribiendo(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

/**
 * An 8 px reference grid toggled with the G key. Mounted once in the root layout (so it is
 * available on every screen, login included) and kept above modals without catching clicks.
 * Its on/off state survives navigation via localStorage. In development it is always
 * available; in production only the admin role sees it (the Shell writes data-rol on <html>).
 */
export function GridOverlay() {
  const [on, setOn] = useState(false)

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore the saved preference on mount
    setOn(localStorage.getItem('grid8') === '1')
    function onKey(e: KeyboardEvent) {
      if (e.key.toLowerCase() !== 'g') return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (escribiendo(e.target)) return
      setOn((v) => {
        const next = !v
        localStorage.setItem('grid8', next ? '1' : '0')
        return next
      })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // `on` only turns true inside the effect, so this runs client-side (document is safe here).
  if (!on) return null
  const permitido = DEV || document.documentElement.getAttribute('data-rol') === 'admin'
  if (!permitido) return null
  return <div className="grid8" aria-hidden />
}
