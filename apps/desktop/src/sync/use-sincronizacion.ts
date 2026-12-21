import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { db } from '@/db/client'
import type { CajaLocal } from '@/db/repos/comercio'
import { mensajeError } from '@/lib/errores'
import { ErrorDelServidor, servidor } from '@/lib/servidor'
import { useSync } from '@/stores/sync'
import { sincronizar } from './motor'

/** Pause between rounds: online, without connection, after an unexpected error. */
const ESPERA_MS = { ok: 5_000, sinConexion: 15_000, error: 30_000 }

/**
 * Background sync while the app is open (PROJECT_SPEC §3): every few seconds uploads the
 * outbox and downloads changes. Selling never waits for it: the caja works offline.
 */
export function useSincronizacion(caja: CajaLocal | null) {
  const queryClient = useQueryClient()
  const cajaId = caja?.id ?? null

  useEffect(() => {
    if (!cajaId) return
    let cancelado = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const transporte = { push: servidor.syncPush, pull: servidor.syncPull }

    const vuelta = async () => {
      let espera = ESPERA_MS.ok
      try {
        const r = await sincronizar(db, transporte)
        useSync.setState({ estado: 'al_dia', ultimoOk: new Date().toISOString(), error: null })
        // New data from the server: refresh whatever screen is open.
        if (r.recibidos > 0) await queryClient.invalidateQueries()
        else await queryClient.invalidateQueries({ queryKey: ['estado-cola'] })
      } catch (e) {
        const code = e instanceof ErrorDelServidor ? e.detalle.code : null
        if (code === 'dispositivo_revocado' || code === 'no_autenticado') {
          useSync.setState({ estado: 'revocada', error: mensajeError(e) })
          return // stays revoked until the PC is linked again
        }
        if (code === 'sin_vincular') {
          useSync.setState({ estado: 'sin_vincular', error: null })
          return
        }
        if (code === 'sin_conexion') {
          useSync.setState({ estado: 'sin_conexion', error: mensajeError(e) })
          espera = ESPERA_MS.sinConexion
        } else {
          useSync.setState({ estado: 'error', error: mensajeError(e) })
          espera = ESPERA_MS.error
        }
      }
      if (!cancelado) timer = setTimeout(() => void vuelta(), espera)
    }

    void vuelta()
    return () => {
      cancelado = true
      clearTimeout(timer)
    }
  }, [cajaId, queryClient])
}
