import { diferenciaApertura, formatARS, formatPesosInput, parsePesos } from '@kiosco/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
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
import { abrirTurno, montoSugerido } from '@/db/repos/turnos'
import { useActor } from '@/hooks/use-actor'
import { mensajeError } from '@/lib/errores'
import { cn } from '@/lib/utils'

/**
 * Opening: the cash comes preloaded with what the previous shift left; confirming a
 * different amount stores the difference in this shift (with an optional reason).
 */
export function AperturaTurno() {
  const actor = useActor()
  const sugerido = useQuery({
    queryKey: ['turno-sugerido', actor.cajaId],
    queryFn: () => montoSugerido(db, actor.cajaId),
  })
  // Wait for the fresh value (a cached one may be stale right after a close), and remount
  // the form if it changes so the amount comes preloaded.
  if (sugerido.isPending || sugerido.isFetching) return null
  const valor = sugerido.data ?? null
  return <FormApertura key={String(valor)} sugerido={valor} />
}

function FormApertura({ sugerido }: { sugerido: number | null }) {
  const actor = useActor()
  const queryClient = useQueryClient()
  const [texto, setTexto] = useState(sugerido === null ? '' : formatPesosInput(sugerido))
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  const monto = texto.trim() === '' ? 0 : parsePesos(texto)
  const diferencia = monto === null ? 0 : diferenciaApertura(sugerido, monto)

  const abrir = async () => {
    if (monto === null) return setError('Importe inválido (ej.: 5.000)')
    setGuardando(true)
    try {
      await abrirTurno(db, actor, { montoInicial: monto, motivoDiferencia: motivo })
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
            {sugerido === null
              ? 'Contá el efectivo con el que arranca la caja.'
              : `El turno anterior dejó ${formatARS(sugerido)}. Contalo y confirmalo, o escribí lo que hay.`}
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
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  setTexto(e.target.value)
                  setError(null)
                }}
              />
            </div>
            <p className="min-h-5 text-sm text-destructive" role="alert">
              {error}
            </p>
            {diferencia !== 0 && (
              <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
                <p className={cn('text-sm font-medium', diferencia < 0 && 'text-destructive')}>
                  Diferencia con lo que dejó el turno anterior: {diferencia > 0 ? '+' : '−'}
                  {formatARS(Math.abs(diferencia))}
                </p>
                <Input
                  aria-label="Motivo de la diferencia (opcional)"
                  placeholder="Motivo (opcional)"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">Queda registrada en tu turno.</p>
              </div>
            )}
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
