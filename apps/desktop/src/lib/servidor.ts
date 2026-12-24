import { invoke } from '@tauri-apps/api/core'
import type { RespuestaVinculacion } from '@/db/repos/vinculacion-servidor'
import type { RespuestaPull } from '@/sync/motor'
import type { CambioPush, ResultadoPush } from '@/sync/repo'

/**
 * Own server, through Rust (src-tauri/src/servidor.rs). Tokens never reach this side: the
 * admin session stays in Rust memory and the caja's device token in the OS keyring.
 */
export interface ErrorServidor {
  status: number
  code: string
  message: string
}

export class ErrorDelServidor extends Error {
  constructor(readonly detalle: ErrorServidor) {
    super(detalle.message)
  }
}

async function llamar<T>(comando: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(comando, args)
  } catch (e) {
    if (e && typeof e === 'object' && 'message' in e && 'code' in e) {
      throw new ErrorDelServidor(e as ErrorServidor)
    }
    throw e
  }
}

/** Queue state sent with the first pull page (shown in the panel). */
export interface EstadoColaReporte {
  pendientes: number
  conError: number
  ultimoError: string | null
  erroresPull: number
  ultimoErrorPull: string | null
}

export interface SedeServidor {
  id: string
  nombre: string
  codigo: string
  cajas: { id: string; nombre: string; numero: number; pcVinculada: boolean }[]
}

export const servidor = {
  url: () => llamar<string>('servidor_url'),
  login: (email: string, password: string) =>
    llamar<{ paso: 'enrolar' | 'verificar' }>('servidor_login', { email, password }),
  mfaEnrolar: () => llamar<{ qr: string; secreto: string }>('servidor_mfa_enrolar'),
  mfaVerificar: (codigo: string) => llamar<null>('servidor_mfa_verificar', { codigo }),
  sedes: () => llamar<{ sedes: SedeServidor[] }>('servidor_sedes').then((r) => r.sedes),
  vincular: (cajaId: string, reemplazar: boolean) =>
    llamar<RespuestaVinculacion>('servidor_vincular', { cajaId, reemplazar }),
  cerrarSesion: () => llamar<null>('servidor_cerrar_sesion'),
  /** With the device token (keyring, in Rust). */
  syncPush: (cambios: CambioPush[]) => llamar<ResultadoPush>('sync_push', { cambios }),
  syncPull: (cursor: string | null, cola?: EstadoColaReporte) =>
    llamar<RespuestaPull>('sync_pull', { cursor, cola: cola ?? null }),
  /** Invoice (or credit note) of a pushed sale, requested to ARCA by the server now. */
  arcaFacturar: (ventaId: string) =>
    llamar<{ comprobantes: Record<string, unknown>[] }>('arca_facturar', { ventaId }),
  /** Auto-update (src-tauri/src/actualizacion.rs): only builds made by CI can do it. */
  actualizacionHabilitada: () => llamar<boolean>('actualizacion_habilitada'),
  actualizacionBuscar: () =>
    llamar<{ version: string; notas: string | null } | null>('actualizacion_buscar'),
  actualizacionInstalar: () => llamar<null>('actualizacion_instalar'),
}
