import {
  formatARS,
  MEDIO_PAGO_LABEL,
  MEDIOS_COBRO_VALE,
  parsePesos,
  validarCobroVale,
  type MedioCobroVale,
} from '@kiosco/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { EstadoVacio, Pagina } from '@/components/pagina'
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { db } from '@/db/client'
import { cobrarVale, listarVales, totalPendienteVales, type ValeFila } from '@/db/repos/vales'
import { useActor } from '@/hooks/use-actor'
import { avisarErrorImpresion, imprimirCobroVale } from '@/impresion/servicio'
import { mensajeError } from '@/lib/errores'
import { useSesion } from '@/stores/sesion'

const fecha = (iso: string) =>
  new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso))

/**
 * Vales: sales the customer signed for and pays later. Any user can charge them (the money
 * goes into their open shift); vales of every caja arrive by sync.
 */
export function ValesPage() {
  const [estado, setEstado] = useState<'pendientes' | 'pagados'>('pendientes')
  const [busqueda, setBusqueda] = useState('')
  const [cobrando, setCobrando] = useState<ValeFila | null>(null)
  const lista = useQuery({
    queryKey: ['vales', estado, busqueda],
    queryFn: () => listarVales(db, { estado, busqueda }),
  })
  const total = useQuery({ queryKey: ['vales', 'total'], queryFn: () => totalPendienteVales(db) })

  return (
    <Pagina
      titulo="Vales"
      descripcion={`Ventas que se firmaron para pagar después. Adeudado en total: ${formatARS(total.data ?? 0)}.`}
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label="Estado" className="flex gap-1">
          {(['pendientes', 'pagados'] as const).map((e) => (
            <Button
              key={e}
              role="radio"
              aria-checked={estado === e}
              variant={estado === e ? 'default' : 'outline'}
              onClick={() => setEstado(e)}
            >
              {e === 'pendientes' ? 'Pendientes' : 'Pagados'}
            </Button>
          ))}
        </div>
        <div className="relative ml-auto w-64">
          <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
          <Input
            aria-label="Buscar por número"
            placeholder="Número del vale"
            className="pl-8"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
          />
        </div>
      </div>

      {lista.isError ? (
        <EstadoVacio>No se pudieron cargar los vales: {mensajeError(lista.error)}</EstadoVacio>
      ) : lista.data?.length === 0 ? (
        <EstadoVacio>
          {estado === 'pendientes' ? 'No hay vales pendientes.' : 'No hay vales pagados.'}
        </EstadoVacio>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Número</TableHead>
                <TableHead>Fecha</TableHead>
                <TableHead>Dónde</TableHead>
                <TableHead className="text-right">Monto</TableHead>
                <TableHead className="text-right">Pagado</TableHead>
                <TableHead className="text-right">Debe</TableHead>
                {estado === 'pendientes' && <TableHead />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {lista.data?.map((v) => (
                <TableRow key={v.id}>
                  <TableCell className="font-mono">{v.numero}</TableCell>
                  <TableCell>{fecha(v.fecha)}</TableCell>
                  <TableCell>
                    {v.sede} · {v.caja}
                    <div className="text-xs text-muted-foreground">Atendió {v.atendio}</div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatARS(v.monto)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatARS(v.cobrado)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {formatARS(v.pendiente)}
                  </TableCell>
                  {estado === 'pendientes' && (
                    <TableCell className="text-right">
                      <Button size="sm" onClick={() => setCobrando(v)}>
                        Cobrar
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {cobrando && <CobrarValeDialog vale={cobrando} onCerrar={() => setCobrando(null)} />}
    </Pagina>
  )
}

/** Payment of a vale (all of it or a part), in the user's open shift. */
function CobrarValeDialog({ vale, onCerrar }: { vale: ValeFila; onCerrar(): void }) {
  const actor = useActor()
  const perfil = useSesion((s) => s.perfil)
  const queryClient = useQueryClient()
  const [monto, setMonto] = useState('')
  const [medio, setMedio] = useState<MedioCobroVale>('efectivo')
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  const guardar = async () => {
    // Empty = all that is owed.
    const cts = monto.trim() ? parsePesos(monto) : vale.pendiente
    const invalido =
      cts === null ? 'Importe inválido (ej.: 1.234,50)' : validarCobroVale(cts, vale.pendiente)
    if (invalido || cts === null) return setError(invalido)
    setGuardando(true)
    try {
      const r = await cobrarVale(db, actor, { valeId: vale.id, monto: cts, medio })
      void queryClient.invalidateQueries({ queryKey: ['vales'] })
      void queryClient.invalidateQueries({ queryKey: ['estado-cola'] })
      toast.success(
        r.pendiente > 0
          ? `Pago de ${formatARS(cts)} registrado. Queda debiendo ${formatARS(r.pendiente)}`
          : `Vale ${r.numero} pagado`,
      )
      onCerrar()
      void imprimirCobroVale(actor.cajaId, {
        numero: r.numero,
        monto: cts,
        medio,
        pendiente: r.pendiente,
        empleado: perfil?.nombre ?? '',
        fecha: r.fecha,
      }).then((p) => !p.ok && avisarErrorImpresion(p))
    } catch (e) {
      setError(mensajeError(e))
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !guardando && onCerrar()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Cobrar vale {vale.numero}</DialogTitle>
          <DialogDescription>
            Debe {formatARS(vale.pendiente)}. Entra a tu turno abierto.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            void guardar()
          }}
        >
          <div role="radiogroup" aria-label="Medio de pago" className="grid grid-cols-2 gap-2">
            {MEDIOS_COBRO_VALE.map((m) => (
              <Button
                key={m}
                type="button"
                role="radio"
                aria-checked={medio === m}
                variant={medio === m ? 'default' : 'outline'}
                onClick={() => setMedio(m)}
              >
                {MEDIO_PAGO_LABEL[m]}
              </Button>
            ))}
          </div>
          <div className="space-y-1">
            <label htmlFor="vale-monto" className="text-sm font-medium">
              Monto (vacío = todo lo que debe)
            </label>
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground">$</span>
              <Input
                id="vale-monto"
                autoFocus
                inputMode="decimal"
                className="h-12 text-2xl tabular-nums"
                placeholder={formatARS(vale.pendiente)}
                value={monto}
                onChange={(e) => {
                  setMonto(e.target.value)
                  setError(null)
                }}
              />
            </div>
          </div>
          <p className="min-h-5 text-sm text-destructive" role="alert">
            {error}
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCerrar} disabled={guardando}>
              Cancelar (Esc)
            </Button>
            <Button type="submit" disabled={guardando}>
              Cobrar (Enter)
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
