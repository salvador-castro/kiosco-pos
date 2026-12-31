'use client'

import { useMe } from '@/components/panel/encabezado'
import { GestionTaxonomia } from '@/components/panel/gestion-taxonomia'
import { Shell } from '@/components/panel/shell'

export default function ProveedoresPage() {
  const { me, error } = useMe()
  if (error)
    return (
      <p className="p-6 text-muted-foreground">
        No se pudo cargar la página. Actualizá e intentá de nuevo.
      </p>
    )
  if (!me) return <p className="p-6 text-muted-foreground">Cargando…</p>

  return (
    <Shell me={me} titulo="Proveedores">
      <GestionTaxonomia base="proveedores" clave="proveedores" singular="proveedor" />
    </Shell>
  )
}
