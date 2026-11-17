import { create } from 'zustand'
import type { TerminalLocal } from '@/db/repos/comercio'
import type { PerfilSesion } from '@/db/repos/login'

interface SesionState {
  /** This machine's terminal (null until the first-run wizard is completed). */
  terminal: TerminalLocal | null
  /** Logged-in user. Lives only in memory: restarting the app always asks for the PIN. */
  perfil: PerfilSesion | null
  /** Last user, preselected on the login screen after a lock. */
  ultimoPerfilId: string | null
  setTerminal(terminal: TerminalLocal | null): void
  iniciar(perfil: PerfilSesion): void
  bloquear(): void
}

export const useSesion = create<SesionState>()((set) => ({
  terminal: null,
  perfil: null,
  ultimoPerfilId: null,
  setTerminal: (terminal) => set({ terminal }),
  iniciar: (perfil) => set({ perfil, ultimoPerfilId: perfil.id }),
  bloquear: () => set({ perfil: null }),
}))
