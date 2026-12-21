import { useQuery } from '@tanstack/react-query'
import { Cloud, CloudAlert, CloudOff, RefreshCw, TriangleAlert } from 'lucide-react'
import { db } from '@/db/client'
import { cn } from '@/lib/utils'
import { estadoCola } from '@/sync/repo'
import { useSync } from '@/stores/sync'

const hora = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : '—'

/** Footer status: synced / pending / offline / errors / PC unlinked. */
export function IndicadorSync({ className }: { className?: string }) {
  const { estado, ultimoOk, error } = useSync()
  const cola = useQuery({
    queryKey: ['estado-cola'],
    queryFn: () => estadoCola(db),
    refetchInterval: 5_000,
  })
  const pendientes = cola.data?.pendientes ?? 0
  const conError = cola.data?.conError ?? 0
  const pend = pendientes ? ` · ${pendientes} pendiente${pendientes === 1 ? '' : 's'}` : ''

  let icono = <Cloud className="size-3.5" />
  let texto = 'Sincronizado'
  let titulo = `Última sincronización: ${hora(ultimoOk)}`
  let tono = ''

  if (estado === 'iniciando') {
    icono = <RefreshCw className="size-3.5" />
    texto = `Conectando…${pend}`
  } else if (estado === 'sin_vincular') {
    icono = <CloudOff className="size-3.5" />
    texto = `Modo local${pend}`
    titulo = 'Esta base no está vinculada al servidor'
  } else if (estado === 'revocada') {
    icono = <TriangleAlert className="size-3.5" />
    texto = `PC desvinculada${pend}`
    titulo = `${error ?? ''} Las ventas siguen guardándose en esta PC.`
    tono = 'text-destructive'
  } else if (estado === 'sin_conexion') {
    icono = <CloudOff className="size-3.5" />
    texto = `Sin conexión${pend}`
    titulo = `Última sincronización: ${hora(ultimoOk)}. Las ventas se guardan y se envían al volver la conexión.`
    tono = 'text-amber-600 dark:text-amber-500'
  } else if (estado === 'error' || conError > 0) {
    icono = <CloudAlert className="size-3.5" />
    texto = conError ? `${conError} con error${pend}` : `Error de sincronización${pend}`
    titulo = cola.data?.ultimoError ?? error ?? ''
    tono = 'text-amber-600 dark:text-amber-500'
  } else if (pendientes) {
    texto = `Enviando${pend}`
  }

  return (
    <span className={cn('flex items-center gap-1.5', tono, className)} title={titulo}>
      {icono} {texto}
    </span>
  )
}
