import { formatARS, totales } from '@kiosco/shared'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Confirmar } from '@/components/confirmar'
import { mensajeError } from '@/lib/errores'
import { cancelarCarrito, useCarrito } from '@/stores/carrito'

const isTauri = '__TAURI_INTERNALS__' in window

/**
 * Closing the window with a cart asks for confirmation; confirming audits the cart as
 * `venta_cancelada` ("cierre de la app") before closing. A crash or kill skips this, but
 * the snapshot is audited on the next start.
 */
export function CierreVentana() {
  const [pidiendo, setPidiendo] = useState(false)
  const carrito = useCarrito((s) => s.carrito)

  useEffect(() => {
    if (!isTauri) return
    const ventana = getCurrentWindow()
    const p = ventana.onCloseRequested((e) => {
      if (useCarrito.getState().carrito.items.length === 0) return
      e.preventDefault()
      setPidiendo(true)
    })
    return () => {
      void p.then((unlisten) => unlisten())
    }
  }, [])

  const t = totales(carrito)
  return (
    <Confirmar
      abierto={pidiendo}
      titulo="Hay una venta sin cobrar"
      descripcion={`Si cerrás la app, la venta en curso (${carrito.items.length} ítems, ${formatARS(t.total)}) se cancela y queda registrado.`}
      accion="Cancelar venta y cerrar"
      destructivo
      onConfirmar={() => {
        cancelarCarrito('cierre de la app')
          .then(() => getCurrentWindow().destroy())
          .catch((e: unknown) => {
            setPidiendo(false)
            toast.error(mensajeError(e))
          })
      }}
      onCerrar={() => setPidiendo(false)}
    />
  )
}
