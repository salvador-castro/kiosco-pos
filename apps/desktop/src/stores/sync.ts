import { create } from 'zustand'

export type EstadoSync =
  /** Before the first round. */
  | 'iniciando'
  | 'al_dia'
  | 'sin_conexion'
  /** The server revoked this PC ("Reemplazar PC" or from the panel): stops syncing. */
  | 'revocada'
  /** No device token: a development database made with the local wizard. */
  | 'sin_vincular'
  | 'error'

interface SyncState {
  estado: EstadoSync
  /** ISO time of the last complete round. */
  ultimoOk: string | null
  error: string | null
}

export const useSync = create<SyncState>()(() => ({
  estado: 'iniciando',
  ultimoOk: null,
  error: null,
}))
