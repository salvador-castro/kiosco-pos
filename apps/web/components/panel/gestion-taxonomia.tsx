'use client'

import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api } from '@/lib/cliente'
import { avisarError, avisarExito } from '@/lib/toast'

interface Item {
  id: string
  nombre: string
}

type Modal =
  { tipo: 'nuevo' } | { tipo: 'editar'; it: Item } | { tipo: 'eliminar'; it: Item } | null

/** CRUD list of a catalog taxonomy (categorías or proveedores), con popups. */
export function GestionTaxonomia({
  titulo,
  singular,
  base,
  clave,
}: {
  titulo?: string
  /** Noun for the dialogs, e.g. "proveedor". */
  singular: string
  /** API segment, e.g. "categorias". */
  base: string
  /** Response key, e.g. "categorias". */
  clave: string
}) {
  const [items, setItems] = useState<Item[]>([])
  const [modal, setModal] = useState<Modal>(null)

  async function cargar() {
    try {
      const r = await api<Record<string, Item[]>>(`/api/${base}`)
      setItems(r[clave] ?? [])
    } catch (e) {
      avisarError(e)
    }
  }
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void cargar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function accion(fn: () => Promise<unknown>, exito: string) {
    try {
      await fn()
      setModal(null)
      await cargar()
      avisarExito(exito)
    } catch (e) {
      avisarError(e)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {titulo && <h3 className="text-sm font-semibold">{titulo}</h3>}
      <div>
        <Button size="sm" variant="outline" onClick={() => setModal({ tipo: 'nuevo' })}>
          <Plus className="size-4" /> Agregar {singular}
        </Button>
      </div>
      <ul className="flex flex-col divide-y rounded-md border">
        {items.length === 0 && <li className="p-2 text-sm text-muted-foreground">Vacío.</li>}
        {items.map((it) => (
          <li key={it.id} className="flex items-center gap-2 p-2 text-sm">
            <span className="flex-1">{it.nombre}</span>
            <Button size="sm" variant="ghost" onClick={() => setModal({ tipo: 'editar', it })}>
              <Pencil className="size-4" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive"
              onClick={() => setModal({ tipo: 'eliminar', it })}
            >
              <Trash2 className="size-4" />
            </Button>
          </li>
        ))}
      </ul>

      {(modal?.tipo === 'nuevo' || modal?.tipo === 'editar') && (
        <FormNombre
          singular={singular}
          inicial={modal.tipo === 'editar' ? modal.it.nombre : ''}
          onClose={() => setModal(null)}
          onGuardar={(nombre) =>
            void accion(
              () =>
                modal.tipo === 'editar'
                  ? api(`/api/${base}/${modal.it.id}`, { method: 'PATCH', body: { nombre } })
                  : api(`/api/${base}`, { body: { nombre } }),
              modal.tipo === 'editar' ? 'Cambios guardados.' : `Se agregó «${nombre}».`,
            )
          }
        />
      )}

      {modal?.tipo === 'eliminar' && (
        <Dialog open onOpenChange={(o) => !o && setModal(null)}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>Eliminar “{modal.it.nombre}”</DialogTitle>
              <DialogDescription>
                Los productos que lo usan quedan sin asignar. Las cajas lo reciben en la próxima
                sincronización.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setModal(null)}>
                Cancelar
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() =>
                  void accion(
                    () => api(`/api/${base}/${modal.it.id}`, { method: 'DELETE' }),
                    `Se eliminó «${modal.it.nombre}».`,
                  )
                }
              >
                Eliminar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

function FormNombre({
  singular,
  inicial,
  onGuardar,
  onClose,
}: {
  singular: string
  inicial: string
  onGuardar: (nombre: string) => void
  onClose: () => void
}) {
  const [nombre, setNombre] = useState(inicial)
  const esEdicion = inicial !== ''
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{esEdicion ? `Editar ${singular}` : `Nuevo ${singular}`}</DialogTitle>
          <DialogDescription>Nombre del {singular}.</DialogDescription>
        </DialogHeader>
        <form
          id="form-taxonomia"
          onSubmit={(e) => {
            e.preventDefault()
            if (nombre.trim()) onGuardar(nombre.trim())
          }}
        >
          <div className="grid gap-1">
            <Label htmlFor="tax-nombre">Nombre</Label>
            <Input
              id="tax-nombre"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              autoFocus
            />
          </div>
        </form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form="form-taxonomia">
            {esEdicion ? 'Guardar' : 'Agregar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
