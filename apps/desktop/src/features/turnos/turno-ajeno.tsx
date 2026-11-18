import { antiguedadTurno, can } from '@kiosco/shared'
import { AlertTriangle, Lock } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import type { TurnoAbierto } from '@/db/repos/turnos'
import { solicitarAutorizacion } from '@/features/autorizacion/solicitud'
import { cn } from '@/lib/utils'
import { useSesion } from '@/stores/sesion'
import { CierreTurnoDialog } from './cierre-dialog'

/**
 * Another user's shift is open in this caja: selling is blocked until it's closed (by its
 * owner, or a forced close). The rest of the app stays usable. A shift from an earlier
 * day stands out: someone forgot to close it.
 */
export function TurnoAjeno({ turno }: { turno: TurnoAbierto }) {
  const perfil = useSesion((s) => s.perfil)
  const bloquear = useSesion((s) => s.bloquear)
  const [cierre, setCierre] = useState<{ autorizadoPor: string | null } | null>(null)
  const antiguedad = antiguedadTurno(new Date(turno.abiertoEn), new Date())
  const puedeForzar = can(perfil, 'turno.cierre_forzado')

  const forzar = async () => {
    if (puedeForzar) return setCierre({ autorizadoPor: null })
    const enc = await solicitarAutorizacion(
      `Cerrar el turno #${turno.numero} de ${turno.abiertoPor} (cierre forzado).`,
    )
    if (enc) setCierre({ autorizadoPor: enc.id })
  }

  return (
    <div className="flex h-full items-center justify-center p-6">
      <Card className={cn('w-full max-w-md', antiguedad.deOtroDia && 'border-amber-500 border-2')}>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            Turno de {turno.abiertoPor} abierto
            {antiguedad.deOtroDia && (
              <Badge className="bg-amber-500 text-white">
                <AlertTriangle /> De otro día
              </Badge>
            )}
          </CardTitle>
          <CardDescription
            className={cn(
              antiguedad.deOtroDia && 'text-base font-semibold text-amber-700 dark:text-amber-400',
            )}
          >
            Turno #{turno.numero}, abierto {antiguedad.texto}.
            {antiguedad.deOtroDia && ' No se cerró: revisalo antes de seguir.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>
            Solo {turno.abiertoPor} vende en su turno. Para vender vos, primero hay que cerrarlo:
            que lo cierre {turno.abiertoPor}, o un cierre forzado
            {puedeForzar ? '' : ' (con PIN de un encargado)'}.
          </p>
          <p>El resto de las pantallas se puede usar igual.</p>
        </CardContent>
        <CardFooter className="flex flex-wrap gap-2">
          <Button onClick={() => void forzar()}>Cerrar el turno de {turno.abiertoPor}</Button>
          <Button variant="outline" onClick={bloquear}>
            <Lock /> Bloquear
          </Button>
        </CardFooter>
      </Card>
      {cierre && (
        <CierreTurnoDialog
          turno={turno}
          autorizadoPor={cierre.autorizadoPor}
          onCerrar={() => setCierre(null)}
        />
      )}
    </div>
  )
}
