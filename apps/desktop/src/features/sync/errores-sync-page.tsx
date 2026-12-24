import { useQuery } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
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
import { mensajeError } from '@/lib/errores'
import { detalleErroresSync } from '@/sync/repo'
import { useSync } from '@/stores/sync'

const fechaHora = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('es-AR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—'

/**
 * Admin diagnostic (permiso `sistema.sync`): what the footer's "N con error" hides — the
 * uploads the server rejected and keeps retrying, and the rows the last download could not
 * apply. Read-only; the background sync keeps retrying on its own.
 */
export function ErroresSyncPage() {
  const { estado, error } = useSync()
  const q = useQuery({
    queryKey: ['errores-sync'],
    queryFn: () => detalleErroresSync(db),
    refetchInterval: 5_000,
  })

  const push = q.data?.push ?? []
  const pull = q.data?.pull ?? []

  return (
    <Pagina
      titulo="Errores de sincronización"
      descripcion="Qué no pudo subir o bajar esta caja. Se reintenta solo; esta pantalla es para diagnosticar."
      acciones={
        <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
          <RefreshCw className="size-4" /> Actualizar
        </Button>
      }
    >
      {estado === 'revocada' && (
        <EstadoVacio>
          Esta PC está desvinculada del servidor. {error ?? ''} Las ventas siguen guardándose
          localmente; volvé a vincularla para sincronizar.
        </EstadoVacio>
      )}

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">
          Subidas rechazadas {push.length > 0 && <Badge variant="destructive">{push.length}</Badge>}
        </h3>
        {q.isError ? (
          <EstadoVacio>No se pudo cargar: {mensajeError(q.error)}</EstadoVacio>
        ) : push.length === 0 ? (
          <EstadoVacio>No hay subidas rechazadas.</EstadoVacio>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tabla</TableHead>
                <TableHead>Registro</TableHead>
                <TableHead>Intentos</TableHead>
                <TableHead>En cola desde</TableHead>
                <TableHead>Próximo intento</TableHead>
                <TableHead>Error</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {push.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">{p.tabla}</TableCell>
                  <TableCell className="font-mono text-xs">{p.entidadId}</TableCell>
                  <TableCell>{p.intentos}</TableCell>
                  <TableCell className="whitespace-nowrap">{fechaHora(p.createdAt)}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {fechaHora(p.proximoIntentoEn)}
                  </TableCell>
                  <TableCell className="text-destructive">{p.ultimoError}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">
          No se pudieron aplicar (última bajada){' '}
          {pull.length > 0 && <Badge variant="destructive">{pull.length}</Badge>}
        </h3>
        {pull.length === 0 ? (
          <EstadoVacio>No hubo errores al bajar cambios.</EstadoVacio>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tabla</TableHead>
                <TableHead>Registro</TableHead>
                <TableHead>Error</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pull.map((p, i) => (
                <TableRow key={`${p.tabla}-${p.id}-${i}`}>
                  <TableCell className="font-medium">{p.tabla}</TableCell>
                  <TableCell className="font-mono text-xs">{p.id}</TableCell>
                  <TableCell className="text-destructive">{p.error}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </Pagina>
  )
}
