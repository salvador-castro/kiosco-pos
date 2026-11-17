import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

/**
 * Yes/no confirmation for destructive or sensitive actions. `onConfirmar` and `onCerrar`
 * are exclusive; the caller closes it (`abierto = false`) after confirming.
 */
export function Confirmar({
  abierto,
  titulo,
  descripcion,
  accion,
  cancelar = 'Cancelar',
  destructivo = false,
  onConfirmar,
  onCerrar,
}: {
  abierto: boolean
  titulo: string
  descripcion: React.ReactNode
  accion: string
  cancelar?: string
  destructivo?: boolean
  onConfirmar(): void
  onCerrar(): void
}) {
  return (
    <AlertDialog open={abierto} onOpenChange={(o) => !o && onCerrar()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{titulo}</AlertDialogTitle>
          <AlertDialogDescription>{descripcion}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{cancelar}</AlertDialogCancel>
          <AlertDialogAction
            className={
              destructivo ? 'bg-destructive text-white hover:bg-destructive/90' : undefined
            }
            onClick={(e) => {
              // Don't let Radix auto-close: that would also fire onOpenChange → onCerrar
              // (the "no" path). Callers close the dialog through their own state.
              e.preventDefault()
              onConfirmar()
            }}
          >
            {accion}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
