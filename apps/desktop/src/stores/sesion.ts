import { create } from 'zustand'
import type { CajaLocal } from '@/db/repos/comercio'
import type { PerfilSesion } from '@/db/repos/login'

interface SesionState {
  /** This PC's caja and its sede (null until the first-run wizard is completed). */
  caja: CajaLocal | null
  /** Logged-in user. Lives only in memory: restarting the app always asks for the PIN. */
  perfil: PerfilSesion | null
  /** Last user, preselected on the login screen after a lock. */
  ultimoPerfilId: string | null
  setCaja(caja: CajaLocal | null): void
  iniciar(perfil: PerfilSesion): void
  bloquear(): void
}

export const useSesion = create<SesionState>()((set) => ({
  caja: null,
  perfil: null,
  ultimoPerfilId: null,
  setCaja: (caja) => set({ caja }),
  iniciar: (perfil) => set({ perfil, ultimoPerfilId: perfil.id }),
  bloquear: () => set({ perfil: null }),
}))
