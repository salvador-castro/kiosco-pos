import { formatARS, parsePesos, totales } from '@kiosco/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Confirmar } from '@/components/confirmar'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { db } from '@/db/client'
import { abrirTurno, turnoAbierto } from '@/db/repos/turnos'
import { descartarCarritoRecuperable } from '@/db/repos/ventas'
import { useActor } from '@/hooks/use-actor'
import { mensajeError } from '@/lib/errores'
import { actualizarCarrito, useCarrito } from '@/stores/carrito'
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
  return (
    <>
      <PantallaVenta turno={turno.data} />
      <RecuperarCarrito />
    </>
  )
}

/** Minimal opening (bloque 4): initial cash. Withdrawals and the Z close: bloque 7. */
function AperturaTurno() {
  const actor = useActor()
  const queryClient = useQueryClient()
  const [texto, setTexto] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  const abrir = async () => {
    const monto = texto.trim() === '' ? 0 : parsePesos(texto)
    if (monto === null) return setError('Importe inválido (ej.: 5.000)')
    setGuardando(true)
    try {
      await abrirTurno(db, actor, { montoInicial: monto })
      await queryClient.invalidateQueries({ queryKey: ['turno'] })
      toast.success(`Turno abierto con ${formatARS(monto)} en caja`)
    } catch (e) {
      toast.error(mensajeError(e))
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className="flex h-full items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Abrir turno</CardTitle>
          <CardDescription>
            Contá el efectivo con el que arranca la caja. Retiros y cierre llegan más adelante.
          </CardDescription>
        </CardHeader>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void abrir()
          }}
        >
          <CardContent className="space-y-2">
            <label htmlFor="monto-inicial" className="text-sm font-medium">
              Efectivo inicial
            </label>
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground">$</span>
              <Input
                id="monto-inicial"
                autoFocus
                inputMode="decimal"
                placeholder="0"
                className="h-12 text-2xl tabular-nums"
                value={texto}
                onChange={(e) => {
                  setTexto(e.target.value)
                  setError(null)
                }}
              />
            </div>
            <p className="min-h-5 text-sm text-destructive" role="alert">
              {error}
            </p>
          </CardContent>
          <CardFooter>
            <Button type="submit" className="w-full" disabled={guardando}>
              Abrir turno (Enter)
            </Button>
          </CardFooter>
        </form>
      </Card>
    </div>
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
