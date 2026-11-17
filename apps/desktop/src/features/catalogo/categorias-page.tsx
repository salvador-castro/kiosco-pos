import { zodResolver } from '@hookform/resolvers/zod'
import { categoriaSchema } from '@kiosco/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { Campo } from '@/components/campo'
import { Confirmar } from '@/components/confirmar'
import { EstadoVacio, Pagina } from '@/components/pagina'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { db } from '@/db/client'
import {
  actualizarCategoria,
  borrarCategoria,
  crearCategoria,
  listarCategorias,
  type Categoria,
} from '@/db/repos/catalogo'
import { useActor } from '@/hooks/use-actor'
import { mensajeError } from '@/lib/errores'

type Dialogo =
  { tipo: 'form'; categoria?: Categoria } | { tipo: 'borrar'; categoria: Categoria } | null

export function CategoriasPage() {
  const actor = useActor()
  const [dialogo, setDialogo] = useState<Dialogo>(null)
  const queryClient = useQueryClient()
  const categorias = useQuery({ queryKey: ['categorias'], queryFn: () => listarCategorias(db) })
  const refrescar = () => void queryClient.invalidateQueries({ queryKey: ['categorias'] })

  const borrar = useMutation({
    mutationFn: (c: Categoria) => borrarCategoria(db, actor, c.id),
    onSuccess: (_, c) => {
      toast.success(`Categoría ${c.nombre} borrada`)
      refrescar()
    },
    onError: (e) => toast.error(mensajeError(e)),
    onSettled: () => setDialogo(null),
  })

  return (
    <Pagina
      titulo="Categorías"
      acciones={
        <Button onClick={() => setDialogo({ tipo: 'form' })}>
          <Plus /> Nueva categoría
        </Button>
      }
    >
      {categorias.data?.length === 0 ? (
        <EstadoVacio>Todavía no hay categorías.</EstadoVacio>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nombre</TableHead>
                <TableHead className="text-right">Productos</TableHead>
                <TableHead className="text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {categorias.data?.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-medium">{c.nombre}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.productos}</TableCell>
                  <TableCell className="space-x-1 text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDialogo({ tipo: 'form', categoria: c })}
                    >
                      <Pencil /> Editar
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDialogo({ tipo: 'borrar', categoria: c })}
                    >
                      <Trash2 /> Borrar
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {dialogo?.tipo === 'form' && (
        <CategoriaDialog
          categoria={dialogo.categoria}
          onCerrar={() => setDialogo(null)}
          onGuardado={refrescar}
        />
      )}
      <Confirmar
        abierto={dialogo?.tipo === 'borrar'}
        titulo={`¿Borrar la categoría ${dialogo?.tipo === 'borrar' ? dialogo.categoria.nombre : ''}?`}
        descripcion="Solo se puede borrar si ningún producto la usa."
        accion="Borrar"
        destructivo
        onConfirmar={() => dialogo?.tipo === 'borrar' && borrar.mutate(dialogo.categoria)}
        onCerrar={() => setDialogo(null)}
      />
    </Pagina>
  )
}

function CategoriaDialog({
  categoria,
  onCerrar,
  onGuardado,
}: {
  categoria?: Categoria | undefined
  onCerrar(): void
  onGuardado(): void
}) {
  const actor = useActor()
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(categoriaSchema),
    defaultValues: { nombre: categoria?.nombre ?? '' },
  })

  const guardar = handleSubmit(async (v) => {
    try {
      if (categoria) await actualizarCategoria(db, actor, categoria.id, v)
      else await crearCategoria(db, actor, v)
      onGuardado()
      onCerrar()
    } catch (e) {
      toast.error(mensajeError(e))
    }
  })

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{categoria ? 'Editar categoría' : 'Nueva categoría'}</DialogTitle>
        </DialogHeader>
        <form id="categoria" noValidate onSubmit={(e) => void guardar(e)}>
          <Campo id="nombre" label="Nombre" error={errors.nombre?.message}>
            <Input id="nombre" autoFocus {...register('nombre')} />
          </Campo>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>
            Cancelar
          </Button>
          <Button type="submit" form="categoria" disabled={isSubmitting}>
            Guardar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
