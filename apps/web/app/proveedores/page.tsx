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
      <p className="text-muted-foreground">
        Crear, renombrar o eliminar los proveedores del catálogo. Al eliminar uno, los productos que
        lo usaban quedan sin proveedor. Las cajas lo reciben en la próxima sincronización.
      </p>
      <GestionTaxonomia base="proveedores" clave="proveedores" singular="proveedor" />
    </Shell>
  )
}
