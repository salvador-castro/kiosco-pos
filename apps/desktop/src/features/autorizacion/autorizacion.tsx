import { useQuery } from '@tanstack/react-query'
import { ShieldCheck } from 'lucide-react'
import { SelectorPerfil } from '@/components/selector-perfil'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { db } from '@/db/client'
import { autorizarEncargado, perfilesActivos, ROLES_AUTORIZAN } from '@/db/repos/login'
import { tauriPins } from '@/lib/pins'
import { useSesion } from '@/stores/sesion'
import { useSolicitud } from './solicitud'

/** Mount once, inside the logged-in layout. */
export function AutorizacionEncargadoDialog() {
  const solicitud = useSolicitud((s) => s.solicitud)
  const caja = useSesion((s) => s.caja)
  const sedeId = caja?.sede.id ?? ''
  const encargados = useQuery({
    queryKey: ['perfiles', 'autorizan', sedeId],
    queryFn: () => perfilesActivos(db, sedeId, ROLES_AUTORIZAN),
    enabled: !!solicitud && !!caja,
  })

  return (
    <Dialog open={!!solicitud} onOpenChange={(open) => !open && solicitud?.resolver(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="size-5" /> Autorización de encargado
          </DialogTitle>
          <DialogDescription>{solicitud?.motivo}</DialogDescription>
        </DialogHeader>
        {solicitud && caja && encargados.data && (
          <SelectorPerfil
            key={solicitud.motivo}
            cajaId={caja.id}
            perfiles={encargados.data}
            intentar={(perfilId, pin) =>
              autorizarEncargado(db, tauriPins, { cajaId: caja.id, sedeId, perfilId, pin })
            }
            onOk={(perfil) => solicitud.resolver(perfil)}
            onCancelar={() => solicitud.resolver(null)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
