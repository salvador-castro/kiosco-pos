'use client'

import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { BotonIcono, Campo, Tabla, Td, Th } from '@/components/panel/ui'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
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
    <div className="flex flex-col gap-4">
      {titulo && <h3 className="font-semibold">{titulo}</h3>}
      <div>
        <Button variant="outline" onClick={() => setModal({ tipo: 'nuevo' })}>
          <Plus /> Agregar {singular}
        </Button>
      </div>
      {items.length === 0 ? (
        <p className="text-muted-foreground">Vacío.</p>
      ) : (
        <Tabla>
          <thead>
            <tr>
              <Th>Nombre</Th>
              <Th className="text-right">Acción</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id}>
                <Td className="font-medium">{it.nombre}</Td>
                <Td>
                  <div className="flex justify-end">
                    <BotonIcono etiqueta="Editar" onClick={() => setModal({ tipo: 'editar', it })}>
                      <Pencil className="size-5" />
                    </BotonIcono>
                    <BotonIcono
                      etiqueta="Eliminar"
                      onClick={() => setModal({ tipo: 'eliminar', it })}
                    >
                      <Trash2 className="size-5" />
                    </BotonIcono>
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      )}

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
            </DialogHeader>
            <p className="text-muted-foreground">
              Los productos que lo usan quedan sin asignar. Las cajas lo reciben en la próxima
              sincronización.
            </p>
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
        </DialogHeader>
        <form
          id="form-taxonomia"
          onSubmit={(e) => {
            e.preventDefault()
            if (nombre.trim()) onGuardar(nombre.trim())
          }}
        >
          <Campo label="Nombre" htmlFor="tax-nombre">
            <Input
              id="tax-nombre"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              autoFocus
            />
          </Campo>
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
