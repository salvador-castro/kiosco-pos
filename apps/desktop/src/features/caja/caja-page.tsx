import { formatARS, totales } from '@kiosco/shared'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Confirmar } from '@/components/confirmar'
import { db } from '@/db/client'
import { turnoAbierto } from '@/db/repos/turnos'
import { descartarCarritoRecuperable } from '@/db/repos/ventas'
import { useActor } from '@/hooks/use-actor'
import { mensajeError } from '@/lib/errores'
import { actualizarCarrito, useCarrito } from '@/stores/carrito'
import { AperturaTurno } from '@/features/turnos/apertura-turno'
import { TurnoAjeno } from '@/features/turnos/turno-ajeno'
import { PantallaVenta } from './pantalla-venta'

export function CajaPage() {
  const actor = useActor()
  const turno = useQuery({
    queryKey: ['turno', actor.cajaId],
    queryFn: () => turnoAbierto(db, actor.cajaId),
  })

  if (turno.isPending) return null
  if (turno.isError) {
    return (
      <p className="p-6 text-destructive">No se pudo leer el turno: {mensajeError(turno.error)}</p>
    )
  }
  if (!turno.data) return <AperturaTurno />
  // Only the shift owner sells: anyone else first has to get it closed.
  if (turno.data.perfilId !== actor.perfilId) return <TurnoAjeno turno={turno.data} />
  return (
    <>
      <PantallaVenta turno={turno.data} />
      <RecuperarCarrito />
    </>
  )
}

/**
 * The app died with a cart (already audited at startup as "cierre inesperado").
 * Recovering loads it as a NEW cart for the current user; discarding drops it.
 */
function RecuperarCarrito() {
  const actor = useActor()
  const recuperable = useCarrito((s) => s.recuperable)
  const enCurso = useCarrito((s) => s.carrito.items.length > 0)
  if (!recuperable) return null
  const t = totales(recuperable.carrito)
  const n = recuperable.carrito.items.length

  const cerrar = () => useCarrito.setState({ recuperable: null })
  return (
    <Confirmar
      abierto={!enCurso}
      titulo="Había una venta sin terminar"
      descripcion={`La app se cerró con ${n} ítem${n === 1 ? '' : 's'} por ${formatARS(t.total)} en la caja. Quedó registrada como cancelada. ¿Querés cargar esos ítems en una venta nueva?`}
      accion="Recuperar ítems"
      onConfirmar={() => {
        cerrar()
        actualizarCarrito(recuperable.carrito, null).catch((e: unknown) =>
          toast.error(mensajeError(e)),
        )
      }}
      onCerrar={() => {
        cerrar()
        descartarCarritoRecuperable(db, actor.cajaId).catch((e: unknown) =>
          toast.error(mensajeError(e)),
        )
      }}
    />
  )
}
