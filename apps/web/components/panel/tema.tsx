'use client'

import { Moon, Sun } from 'lucide-react'
import { useEffect, useState } from 'react'

export type Tema = 'claro' | 'oscuro'

/** Reads the stored/system theme and keeps <html class="dark"> in step. */
function aplicar(tema: Tema) {
  document.documentElement.classList.toggle('dark', tema === 'oscuro')
  localStorage.setItem('tema', tema)
}

/** Inline, runs before paint (in <head>) so the first frame already has the right theme. */
export const TEMA_SCRIPT = `(function(){try{var t=localStorage.getItem('tema');if(!t){t=matchMedia('(prefers-color-scheme: dark)').matches?'oscuro':'claro'}document.documentElement.classList.toggle('dark',t==='oscuro')}catch(e){}})()`

/** Light/dark toggle button for the topbar. */
export function BotonTema() {
  const [tema, setTema] = useState<Tema | null>(null)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the pre-paint theme once mounted (avoids a hydration mismatch)
    setTema(document.documentElement.classList.contains('dark') ? 'oscuro' : 'claro')
  }, [])
  const cambiar = () => {
    const siguiente: Tema = tema === 'oscuro' ? 'claro' : 'oscuro'
    aplicar(siguiente)
    setTema(siguiente)
  }
  return (
    <button
      type="button"
      onClick={cambiar}
      aria-label={tema === 'oscuro' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
      className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
    >
      {tema === 'oscuro' ? <Sun className="size-4.5" /> : <Moon className="size-4.5" />}
    </button>
  )
}
