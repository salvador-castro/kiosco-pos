import { zodResolver } from '@hookform/resolvers/zod'
import { formatCuit, proveedorSchema, type ProveedorInput } from '@kiosco/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import type { z } from 'zod'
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
import { Textarea } from '@/components/ui/textarea'
import { db } from '@/db/client'
import {
  actualizarProveedor,
  borrarProveedor,
  crearProveedor,
  listarProveedores,
  type Proveedor,
} from '@/db/repos/catalogo'
import { useActor } from '@/hooks/use-actor'
import { mensajeError } from '@/lib/errores'

type Dialogo =
  { tipo: 'form'; proveedor?: Proveedor } | { tipo: 'borrar'; proveedor: Proveedor } | null

export function ProveedoresPage() {
  const actor = useActor()
  const [dialogo, setDialogo] = useState<Dialogo>(null)
  const queryClient = useQueryClient()
  const proveedores = useQuery({ queryKey: ['proveedores'], queryFn: () => listarProveedores(db) })
  const refrescar = () => void queryClient.invalidateQueries({ queryKey: ['proveedores'] })

  const borrar = useMutation({
    mutationFn: (p: Proveedor) => borrarProveedor(db, actor, p.id),
    onSuccess: (_, p) => {
      toast.success(`Proveedor ${p.nombre} borrado`)
      refrescar()
    },
    onError: (e) => toast.error(mensajeError(e)),
    onSettled: () => setDialogo(null),
  })

  return (
    <Pagina
      titulo="Proveedores"
      acciones={
        <Button onClick={() => setDialogo({ tipo: 'form' })}>
          <Plus /> Nuevo proveedor
        </Button>
      }
    >
      {proveedores.data?.length === 0 ? (
        <EstadoVacio>Todavía no hay proveedores.</EstadoVacio>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nombre</TableHead>
                <TableHead>CUIT</TableHead>
                <TableHead>Contacto</TableHead>
                <TableHead className="text-right">Productos</TableHead>
                <TableHead className="text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {proveedores.data?.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">{p.nombre}</TableCell>
                  <TableCell className="tabular-nums">
                    {p.cuit ? formatCuit(p.cuit) : '—'}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {[p.telefono, p.email].filter(Boolean).join(' · ') || '—'}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{p.productos}</TableCell>
                  <TableCell className="space-x-1 text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDialogo({ tipo: 'form', proveedor: p })}
                    >
                      <Pencil /> Editar
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDialogo({ tipo: 'borrar', proveedor: p })}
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
        <ProveedorDialog
          proveedor={dialogo.proveedor}
          onCerrar={() => setDialogo(null)}
          onGuardado={refrescar}
        />
      )}
      <Confirmar
        abierto={dialogo?.tipo === 'borrar'}
        titulo={`¿Borrar el proveedor ${dialogo?.tipo === 'borrar' ? dialogo.proveedor.nombre : ''}?`}
        descripcion="Solo se puede borrar si ningún producto lo usa."
        accion="Borrar"
        destructivo
        onConfirmar={() => dialogo?.tipo === 'borrar' && borrar.mutate(dialogo.proveedor)}
        onCerrar={() => setDialogo(null)}
      />
    </Pagina>
  )
}

function ProveedorDialog({
  proveedor,
  onCerrar,
  onGuardado,
}: {
  proveedor?: Proveedor | undefined
  onCerrar(): void
  onGuardado(): void
}) {
  const actor = useActor()
  const {
    register,
    handleSubmit,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<ProveedorInput, unknown, z.output<typeof proveedorSchema>>({
    resolver: zodResolver(proveedorSchema),
    defaultValues: {
      nombre: proveedor?.nombre ?? '',
      cuit: proveedor?.cuit ? formatCuit(proveedor.cuit) : '',
      telefono: proveedor?.telefono ?? '',
      email: proveedor?.email ?? '',
      notas: proveedor?.notas ?? '',
    },
  })

  const guardar = handleSubmit(async () => {
    try {
      // The repository parses the raw input again (source of truth).
      const v = getValues()
      if (proveedor) await actualizarProveedor(db, actor, proveedor.id, v)
      else await crearProveedor(db, actor, v)
      onGuardado()
      onCerrar()
    } catch (e) {
      toast.error(mensajeError(e))
    }
  })

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{proveedor ? 'Editar proveedor' : 'Nuevo proveedor'}</DialogTitle>
        </DialogHeader>
        <form id="proveedor" noValidate onSubmit={(e) => void guardar(e)} className="space-y-4">
          <Campo id="nombre" label="Nombre" error={errors.nombre?.message}>
            <Input id="nombre" autoFocus {...register('nombre')} />
          </Campo>
          <div className="grid grid-cols-2 gap-4">
            <Campo id="cuit" label="CUIT (opcional)" error={errors.cuit?.message}>
              <Input id="cuit" inputMode="numeric" {...register('cuit')} />
            </Campo>
            <Campo id="telefono" label="Teléfono" error={errors.telefono?.message}>
              <Input id="telefono" {...register('telefono')} />
            </Campo>
          </div>
          <Campo id="email" label="Email" error={errors.email?.message}>
            <Input id="email" type="email" {...register('email')} />
          </Campo>
          <Campo id="notas" label="Notas" error={errors.notas?.message}>
            <Textarea id="notas" rows={3} {...register('notas')} />
          </Campo>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>
            Cancelar
          </Button>
          <Button type="submit" form="proveedor" disabled={isSubmitting}>
            Guardar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
