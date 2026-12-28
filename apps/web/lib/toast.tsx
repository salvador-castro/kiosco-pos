import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { mensajeDeError } from './cliente'

/** Success toast for a completed action (create, save, delete, …). */
export function avisarExito(mensaje: string) {
  toast.success(mensaje)
}

/**
 * Error toast with a message a cashier/manager/owner can understand. Pass a caught error
 * (server message or zod issue, via mensajeDeError) or a ready-made string (client validation).
 */
export function avisarError(e: unknown) {
  toast.error(typeof e === 'string' ? e : mensajeDeError(e))
}

/** Neutral info toast. With `persistente`, it stays until dismissed (for guidance to read). */
export function avisar(mensaje: string, opciones?: { persistente?: boolean }) {
  toast.info(mensaje, opciones?.persistente ? { autoClose: false } : undefined)
}

/**
 * Confirmation as a toast (no native window.confirm popup): resolves true if the user confirms,
 * false if they cancel or dismiss it. `tono: 'peligro'` (default) styles the confirm button as
 * destructive; use 'normal' for non-destructive actions.
 */
export function confirmar(
  mensaje: string,
  opciones?: { confirmar?: string; cancelar?: string; tono?: 'peligro' | 'normal' },
): Promise<boolean> {
  const textoConfirmar = opciones?.confirmar ?? 'Confirmar'
  const textoCancelar = opciones?.cancelar ?? 'Cancelar'
  const tono = opciones?.tono ?? 'peligro'
  return new Promise((resolve) => {
    let decidido = false
    const decidir = (valor: boolean, cerrar: () => void) => {
      decidido = true
      cerrar()
      resolve(valor)
    }
    toast.warning(
      ({ closeToast }: { closeToast: () => void }) => (
        <div className="flex flex-col gap-3">
          <p className="text-sm">{mensaje}</p>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => decidir(false, closeToast)}>
              {textoCancelar}
            </Button>
            <Button
              size="sm"
              variant={tono === 'peligro' ? 'destructive' : 'default'}
              onClick={() => decidir(true, closeToast)}
            >
              {textoConfirmar}
            </Button>
          </div>
        </div>
      ),
      {
        autoClose: false,
        closeOnClick: false,
        draggable: false,
        // Dismissing without choosing counts as "cancel".
        onClose: () => {
          if (!decidido) resolve(false)
        },
      },
    )
  })
}
