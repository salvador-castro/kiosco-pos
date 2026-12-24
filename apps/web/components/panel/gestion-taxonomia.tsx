'use client'

import { Pencil, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, mensajeDeError } from '@/lib/cliente'

interface Item {
  id: string
  nombre: string
}

/** CRUD list of a catalog taxonomy (categorías or proveedores). */
export function GestionTaxonomia({
  titulo,
  base,
  clave,
}: {
  titulo?: string
  /** API segment, e.g. "categorias". */
  base: string
  /** Response key, e.g. "categorias". */
  clave: string
}) {
  const [items, setItems] = useState<Item[]>([])
  const [nuevo, setNuevo] = useState('')
  const [editando, setEditando] = useState<string | null>(null)
  const [borrador, setBorrador] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function cargar() {
    try {
      const r = await api<Record<string, Item[]>>(`/api/${base}`)
      setItems(r[clave] ?? [])
    } catch (e) {
      setError(mensajeDeError(e))
    }
  }
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void cargar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function agregar() {
    if (!nuevo.trim()) return
    setError(null)
    try {
      await api(`/api/${base}`, { body: { nombre: nuevo.trim() } })
      setNuevo('')
      await cargar()
    } catch (e) {
      setError(mensajeDeError(e))
    }
  }
  async function guardar(id: string) {
    setError(null)
    try {
      await api(`/api/${base}/${id}`, { method: 'PATCH', body: { nombre: borrador.trim() } })
      setEditando(null)
      await cargar()
    } catch (e) {
      setError(mensajeDeError(e))
    }
  }
  async function eliminar(it: Item) {
    if (
      !window.confirm(`¿Eliminar “${it.nombre}”? Los productos que lo usan quedan sin asignar.`)
    ) {
      return
    }
    setError(null)
    try {
      await api(`/api/${base}/${it.id}`, { method: 'DELETE' })
      await cargar()
    } catch (e) {
      setError(mensajeDeError(e))
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {titulo && <h3 className="text-sm font-semibold">{titulo}</h3>}
      <div className="flex gap-2">
        <Input
          value={nuevo}
          onChange={(e) => setNuevo(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void agregar()}
          placeholder="Agregar…"
          className="max-w-xs"
        />
        <Button size="sm" variant="outline" onClick={() => void agregar()}>
          <Plus className="size-4" />
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <ul className="flex flex-col divide-y rounded-md border">
        {items.length === 0 && <li className="p-2 text-sm text-muted-foreground">Vacío.</li>}
        {items.map((it) => (
          <li key={it.id} className="flex items-center gap-2 p-2 text-sm">
            {editando === it.id ? (
              <>
                <Input
                  value={borrador}
                  onChange={(e) => setBorrador(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void guardar(it.id)}
                  className="max-w-xs"
                  autoFocus
                />
                <Button size="sm" onClick={() => void guardar(it.id)}>
                  Guardar
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditando(null)}>
                  <X className="size-4" />
                </Button>
              </>
            ) : (
              <>
                <span className="flex-1">{it.nombre}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setEditando(it.id)
                    setBorrador(it.nombre)
                  }}
                >
                  <Pencil className="size-4" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => void eliminar(it)}
                >
                  <Trash2 className="size-4" />
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
