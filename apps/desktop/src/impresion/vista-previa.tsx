import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useVistaPrevia } from './servicio'

/** Paper-like monospace preview of a ticket. Mount once inside the session layout. */
export function VistaPreviaDialog() {
  const vista = useVistaPrevia((s) => s.vista)
  const cerrar = () => useVistaPrevia.setState({ vista: null })
  return (
    <Dialog open={!!vista} onOpenChange={(o) => !o && cerrar()}>
      <DialogContent className="sm:max-w-fit">
        <DialogHeader>
          <DialogTitle>{vista?.titulo ?? 'Vista previa del ticket'}</DialogTitle>
          <DialogDescription>Así sale en la impresora ({vista?.ancho} columnas).</DialogDescription>
        </DialogHeader>
        <pre
          className="max-h-[60vh] overflow-auto rounded-md border bg-white p-4 font-mono text-xs leading-snug text-black"
          style={{ width: `calc(${vista?.ancho ?? 48}ch + 2rem + 2px)` }}
        >
          {vista?.texto}
        </pre>
        <DialogFooter>
          <Button onClick={cerrar}>Cerrar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
