import { formatARS } from '@kiosco/shared'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { useNavigate } from 'react-router'
import { EstadoVacio, Pagina } from '@/components/pagina'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { db } from '@/db/client'
import { listarPendientesRevision } from '@/db/repos/productos'
import { mensajeError } from '@/lib/errores'

const fecha = (iso: string) =>
  new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso))

/**
 * Products created by encargados, not reviewed yet (dueño/admin). They have no cost until
 * reviewed: margin reports must flag or exclude them (PROJECT_SPEC §6.5).
 */
export function PendientesRevisionPage() {
  const navigate = useNavigate()
  const pendientes = useQuery({
    queryKey: ['productos', 'pendientes'],
    queryFn: () => listarPendientesRevision(db),
  })

  return (
    <Pagina
      titulo="Productos pendientes de revisión"
      descripcion="Creados por encargados: solo se venden en su sede y no tienen costo. Revisalos para habilitarlos en otras sedes, ajustar el precio general y cargar el costo."
      acciones={
        <Button variant="ghost" onClick={() => void navigate('/productos')}>
          <ArrowLeft /> Volver
        </Button>
      }
    >
      {pendientes.isError ? (
        <EstadoVacio>No se pudo cargar: {mensajeError(pendientes.error)}</EstadoVacio>
      ) : pendientes.data?.length === 0 ? (
        <EstadoVacio>No hay productos pendientes de revisión.</EstadoVacio>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Producto</TableHead>
                <TableHead>Creado por</TableHead>
                <TableHead>Se vende en</TableHead>
                <TableHead className="text-right">Precio general</TableHead>
                <TableHead className="text-right">Costo</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pendientes.data?.map((p) => (
                <TableRow
                  key={p.id}
                  className="cursor-pointer"
                  onClick={() => void navigate(`/productos/${p.id}`)}
                >
                  <TableCell className="font-medium">{p.nombre}</TableCell>
                  <TableCell>
                    {p.creadoPor ?? '—'}
                    <div className="text-xs text-muted-foreground">{fecha(p.createdAt)}</div>
                  </TableCell>
                  <TableCell>{p.sedesHabilitadas.join(', ') || '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatARS(p.precioGeneral)}
                  </TableCell>
                  <TableCell className="text-right">
                    <Badge variant="outline">sin costo</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Pagina>
  )
}
