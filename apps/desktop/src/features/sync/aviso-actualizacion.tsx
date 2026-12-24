import { useQuery } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Confirmar } from '@/components/confirmar'
import { Button } from '@/components/ui/button'
import { db } from '@/db/client'
import { turnoAbierto } from '@/db/repos/turnos'
import { useActor } from '@/hooks/use-actor'
import { mensajeError } from '@/lib/errores'
import { servidor } from '@/lib/servidor'

const CADA = 30 * 60_000

/**
 * Header button when a newer version is published. It installs only with the caja's
 * shift closed (an update restarts the app; sales and the queue are kept on disk).
 */
export function AvisoActualizacion() {
  const actor = useActor()
  const [confirmando, setConfirmando] = useState(false)
  const [instalando, setInstalando] = useState(false)
  const habilitada = useQuery({
    queryKey: ['actualizacion', 'habilitada'],
    queryFn: () => servidor.actualizacionHabilitada(),
    staleTime: Infinity,
  })
  const disponible = useQuery({
    queryKey: ['actualizacion', 'disponible'],
    queryFn: () => servidor.actualizacionBuscar(),
    enabled: habilitada.data === true,
    refetchInterval: CADA,
    staleTime: CADA,
    retry: false,
  })
  const turno = useQuery({
    queryKey: ['turno', actor.cajaId],
    queryFn: () => turnoAbierto(db, actor.cajaId),
    enabled: !!disponible.data,
  })

  const v = disponible.data
  if (!v) return null
  const conTurno = !!turno.data

  const instalar = async () => {
    setConfirmando(false)
    setInstalando(true)
    try {
      await servidor.actualizacionInstalar()
    } catch (e) {
      toast.error(mensajeError(e))
      setInstalando(false)
    }
  }

  return (
    <>
      <Button
        size="sm"
        disabled={instalando}
        title={conTurno ? 'Cerrá el turno de esta caja para actualizar' : undefined}
        onClick={() =>
          conTurno
            ? toast.info('Cerrá el turno de esta caja para actualizar')
            : setConfirmando(true)
        }
      >
        <Download /> {instalando ? 'Actualizando…' : `Actualizar a ${v.version}`}
      </Button>
      <Confirmar
        abierto={confirmando}
        titulo={`Actualizar a la versión ${v.version}`}
        descripcion={
          <>
            La app se descarga, se cierra y se vuelve a abrir sola (tarda un minuto). Las ventas y
            lo que falta sincronizar quedan guardados.
            {v.notas && <span className="mt-2 block whitespace-pre-line">{v.notas}</span>}
          </>
        }
        accion="Actualizar ahora"
        onConfirmar={() => void instalar()}
        onCerrar={() => setConfirmando(false)}
      />
    </>
  )
}
