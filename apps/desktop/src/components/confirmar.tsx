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

/** Yes/no confirmation for destructive or sensitive actions. */
export function Confirmar({
  abierto,
  titulo,
  descripcion,
  accion,
  destructivo = false,
  onConfirmar,
  onCerrar,
}: {
  abierto: boolean
  titulo: string
  descripcion: React.ReactNode
  accion: string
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
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            className={
              destructivo ? 'bg-destructive text-white hover:bg-destructive/90' : undefined
            }
            onClick={onConfirmar}
          >
            {accion}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
