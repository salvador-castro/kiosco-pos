'use client'

import { useMe } from '@/components/panel/encabezado'
import { GestionTaxonomia } from '@/components/panel/gestion-taxonomia'
import { Shell } from '@/components/panel/shell'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export default function CategoriasPage() {
  const { me, error } = useMe()
  if (error)
    return (
      <p className="p-6 text-muted-foreground">
        No se pudo cargar la página. Actualizá e intentá de nuevo.
      </p>
    )
  if (!me) return <p className="p-6 text-muted-foreground">Cargando…</p>

  return (
    <Shell me={me} titulo="Categorías">
      <Card>
        <CardHeader>
          <CardTitle>Categorías</CardTitle>
          <CardDescription>
            Crear, renombrar o eliminar las categorías del catálogo. Al eliminar una, los productos
            que la usaban quedan sin categoría. Las cajas lo reciben en la próxima sincronización.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <GestionTaxonomia base="categorias" clave="categorias" singular="categoría" />
        </CardContent>
      </Card>
    </Shell>
  )
}
