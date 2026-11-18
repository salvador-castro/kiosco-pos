import {
  formatARS,
  MEDIO_PAGO_LABEL,
  type MedioPago,
  type TipoEventoSeguridad,
} from '@kiosco/shared'
import { useQuery } from '@tanstack/react-query'
import { Printer } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { EstadoVacio, Pagina } from '@/components/pagina'
import { Badge } from '@/components/ui/badge'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { db } from '@/db/client'
import type { Actor } from '@/db/repos/comun'
import {
  empleadosConTurnos,
  eventosDeTurno,
  listarTurnos,
  resumenTurno,
  type FilaReporteTurno,
} from '@/db/repos/turnos'
import { useActor } from '@/hooks/use-actor'
import {
  avisarErrorImpresion,
  imprimirZDiario,
  imprimirZTurno,
  lineasZDiario,
  lineasZTurno,
  mostrarVistaPrevia,
  vistaLineas,
} from '@/impresion/servicio'
import { fechaTicket } from '@/impresion/ticket'
import { mensajeError } from '@/lib/errores'
import { cn } from '@/lib/utils'

const TODOS = '__todos__'

/** Today in local time as YYYY-MM-DD (value of <input type="date">). */
function hoy(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Local-day range [from 00:00 of `desde`, to 00:00 of the day after `hasta`) as ISO. */
function rangoLocal(desde: string, hasta: string): { desde: string; hasta: string } {
  const [y1, m1, d1] = desde.split('-').map(Number)
  const [y2, m2, d2] = hasta.split('-').map(Number)
  return {
    desde: new Date(y1 ?? 0, (m1 ?? 1) - 1, d1 ?? 1).toISOString(),
    hasta: new Date(y2 ?? 0, (m2 ?? 1) - 1, (d2 ?? 1) + 1).toISOString(),
  }
}

const diaLegible = (d: string) => d.split('-').reverse().join('/')

const EVENTO_LABEL: Partial<Record<TipoEventoSeguridad, string>> = {
  item_quitado: 'Ítem quitado',
  venta_cancelada: 'Venta cancelada',
  precio_modificado: 'Precio cambiado',
  descuento_aplicado: 'Descuento',
  cajon_abierto_manual: 'Cajón sin venta',
  ticket_reimpreso: 'Ticket reimpreso',
  turno_cierre_forzado: 'Cierre forzado',
  retiro_autorizado: 'Retiro con PIN',
}

const Cifra = ({ cantidad, monto }: { cantidad: number; monto?: number }) =>
  cantidad === 0 ? (
    <span className="text-muted-foreground">—</span>
  ) : (
    <span>
      {cantidad}
      {monto !== undefined && (
        <span className="block text-xs text-muted-foreground">{formatARS(monto)}</span>
      )}
    </span>
  )

const Diferencia = ({ valor }: { valor: number | null }) =>
  valor === null ? (
    <span className="text-muted-foreground">—</span>
  ) : (
    <span className={cn(valor < 0 && 'text-destructive', valor > 0 && 'text-amber-600')}>
      {valor > 0 ? '+' : ''}
      {formatARS(valor)}
    </span>
  )

/**
 * Shift reports of this PC (PROJECT_SPEC §6.5): per shift and per employee, with the
 * audit counters. The consolidated view of every caja of the sede comes with the web
 * panel (F2.3).
 */
export function ReportesPage() {
  const actor = useActor()
  const [desde, setDesde] = useState(hoy)
  const [hasta, setHasta] = useState(hoy)
  const [empleado, setEmpleado] = useState(TODOS)
  const [detalle, setDetalle] = useState<FilaReporteTurno | null>(null)
  const [diaZ, setDiaZ] = useState(hoy)

  const rango = rangoLocal(desde, hasta <= desde ? desde : hasta)
  const turnos = useQuery({
    queryKey: ['reportes', 'turnos', actor.sedeId, rango, empleado],
    queryFn: () =>
      listarTurnos(db, actor, { ...rango, perfilId: empleado === TODOS ? null : empleado }),
  })
  const empleados = useQuery({
    queryKey: ['reportes', 'empleados', actor.sedeId],
    queryFn: () => empleadosConTurnos(db, actor),
  })

  const totales = (turnos.data ?? []).reduce(
    (a, f) => ({
      ventas: a.ventas + f.ventas.cantidad,
      total: a.total + f.ventas.total,
      diferencias: a.diferencias + (f.turno.diferencia ?? 0),
    }),
    { ventas: 0, total: 0, diferencias: 0 },
  )

  const zDiario = async (imprimir: boolean) => {
    const r = rangoLocal(diaZ, diaZ)
    try {
      if (imprimir) {
        const p = await imprimirZDiario(actor, diaLegible(diaZ), r.desde, r.hasta)
        if (!p.ok) avisarErrorImpresion(p)
        else toast.success('Z diario enviado a la impresora')
      } else {
        mostrarVistaPrevia({
          ...(await vistaLineas((ancho) =>
            lineasZDiario(actor, diaLegible(diaZ), r.desde, r.hasta, ancho),
          )),
          titulo: `Cierre del día ${diaLegible(diaZ)}`,
        })
      }
    } catch (e) {
      toast.error(mensajeError(e))
    }
  }

  return (
    <Pagina
      titulo="Reportes"
      descripcion="Turnos de esta caja y sus controles. El consolidado de la sede llega con el panel web."
      acciones={
        <div className="flex items-center gap-2">
          <Input
            type="date"
            aria-label="Día del Z diario"
            className="w-40"
            value={diaZ}
            onChange={(e) => setDiaZ(e.target.value || hoy())}
          />
          <Button variant="outline" onClick={() => void zDiario(false)}>
            Ver Z diario
          </Button>
          <Button variant="outline" onClick={() => void zDiario(true)}>
            <Printer /> Imprimir
          </Button>
        </div>
      }
    >
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className="font-medium">Desde</span>
          <Input
            type="date"
            className="w-40"
            value={desde}
            onChange={(e) => setDesde(e.target.value || hoy())}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">Hasta</span>
          <Input
            type="date"
            className="w-40"
            value={hasta}
            onChange={(e) => setHasta(e.target.value || hoy())}
          />
        </label>
        <Select value={empleado} onValueChange={setEmpleado}>
          <SelectTrigger className="w-48" aria-label="Empleado">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todos los empleados</SelectItem>
            {empleados.data?.map((e) => (
              <SelectItem key={e.id} value={e.id}>
                {e.nombre}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!!turnos.data?.length && (
          <p className="ml-auto text-sm text-muted-foreground">
            {turnos.data.length} turno{turnos.data.length === 1 ? '' : 's'} · {totales.ventas}{' '}
            ventas · {formatARS(totales.total)} · diferencias{' '}
            <Diferencia valor={totales.diferencias} />
          </p>
        )}
      </div>

      {turnos.isError ? (
        <EstadoVacio>No se pudo cargar: {mensajeError(turnos.error)}</EstadoVacio>
      ) : turnos.data?.length === 0 ? (
        <EstadoVacio>No hay turnos en esas fechas.</EstadoVacio>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Turno</TableHead>
                <TableHead>Empleado</TableHead>
                <TableHead>Horario</TableHead>
                <TableHead className="text-right">Ventas</TableHead>
                <TableHead className="text-right">Dif. arqueo</TableHead>
                <TableHead className="text-right">Dif. apertura</TableHead>
                <TableHead className="text-right">Ítems quitados</TableHead>
                <TableHead className="text-right">Canceladas</TableHead>
                <TableHead className="text-right">Descuentos</TableHead>
                <TableHead className="text-right">Precios</TableHead>
                <TableHead className="text-right">Cajón</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {turnos.data?.map((f) => {
                const t = f.turno
                const c = f.contadores
                return (
                  <TableRow key={t.id} className="cursor-pointer" onClick={() => setDetalle(f)}>
                    <TableCell>
                      #{t.numero}
                      <span className="block text-xs text-muted-foreground">{t.cajaNombre}</span>
                    </TableCell>
                    <TableCell>
                      {t.duenio}
                      {t.cierreForzado && (
                        <Badge variant="destructive" className="ml-1.5">
                          forzado
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs tabular-nums">
                      {fechaTicket(t.abiertoEn)}
                      <span className="block">
                        {t.cerradoEn ? (
                          fechaTicket(t.cerradoEn)
                        ) : (
                          <Badge variant="secondary">abierto</Badge>
                        )}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {f.ventas.cantidad}
                      <span className="block text-xs text-muted-foreground">
                        {formatARS(f.ventas.total)}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <Diferencia valor={t.diferencia} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <Diferencia valor={t.diferenciaApertura || null} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <Cifra {...c.itemsQuitados} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <Cifra {...c.ventasCanceladas} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <Cifra {...c.descuentos} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <Cifra {...c.preciosModificados} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <Cifra cantidad={c.cajonManual} />
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {detalle && <DetalleTurno actor={actor} fila={detalle} onCerrar={() => setDetalle(null)} />}
    </Pagina>
  )
}

function DetalleTurno({
  actor,
  fila,
  onCerrar,
}: {
  actor: Actor
  fila: FilaReporteTurno
  onCerrar(): void
}) {
  const t = fila.turno
  const z = useQuery({
    queryKey: ['reportes', 'z', t.id],
    queryFn: async () => {
      const resumen = await resumenTurno(db, t.id)
      return vistaLineas((ancho) => lineasZTurno(actor.cajaId, resumen, ancho))
    },
  })
  const eventos = useQuery({
    queryKey: ['reportes', 'eventos', t.id],
    queryFn: () => eventosDeTurno(db, actor, t.id),
  })

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>
            Turno #{t.numero} · {t.duenio}
          </DialogTitle>
          <DialogDescription>
            {Object.entries(fila.cobrosPorMedio)
              .map(([m, v]) => `${MEDIO_PAGO_LABEL[m as MedioPago]} ${formatARS(v)}`)
              .join(' · ') || 'Sin ventas'}
            {fila.retiros ? ` · retiros ${formatARS(fila.retiros)}` : ''}
            {fila.ingresos ? ` · ingresos ${formatARS(fila.ingresos)}` : ''}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-[auto_1fr]">
          <pre
            className="max-h-[60vh] overflow-auto rounded-md border bg-white p-3 font-mono text-xs leading-snug text-black"
            style={{ width: `calc(${z.data?.ancho ?? 48}ch + 1.5rem + 2px)` }}
          >
            {z.data?.texto ?? 'Cargando…'}
          </pre>
          <div className="min-w-0 space-y-2">
            <p className="text-sm font-medium">Eventos del turno</p>
            {eventos.data?.length === 0 ? (
              <EstadoVacio>Sin eventos.</EstadoVacio>
            ) : (
              <div className="max-h-[56vh] overflow-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Hora</TableHead>
                      <TableHead>Evento</TableHead>
                      <TableHead>Usuario</TableHead>
                      <TableHead>Autorizó</TableHead>
                      <TableHead className="text-right">Monto</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {eventos.data?.map((e) => {
                      const d = e.detalle
                      const monto =
                        typeof d.monto === 'number'
                          ? d.monto
                          : typeof d.total === 'number'
                            ? d.total
                            : null
                      return (
                        <TableRow key={e.id}>
                          <TableCell className="text-xs tabular-nums">
                            {fechaTicket(e.ocurridoEn).slice(11)}
                          </TableCell>
                          <TableCell>
                            {EVENTO_LABEL[e.tipo] ?? e.tipo}
                            {typeof d.descripcion === 'string' && (
                              <span className="block text-xs text-muted-foreground">
                                {d.descripcion}
                              </span>
                            )}
                            {typeof d.motivo === 'string' && (
                              <span className="block text-xs text-muted-foreground">
                                {d.motivo}
                              </span>
                            )}
                          </TableCell>
                          <TableCell>{e.perfil ?? '—'}</TableCell>
                          <TableCell>{e.autorizadoPor ?? '—'}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {monto === null ? '—' : formatARS(monto)}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() =>
              void imprimirZTurno(actor.cajaId, t.id).then((p) => {
                if (!p.ok) avisarErrorImpresion(p)
                else toast.success('Z enviado a la impresora')
              })
            }
          >
            <Printer /> Imprimir Z
          </Button>
          <Button onClick={onCerrar}>Cerrar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
