import {
  formatPorcentajeInput,
  parsePorcentaje,
  PASOS_REDONDEO,
  POLITICAS_STOCK_NEGATIVO,
  type ConfigBalanza,
} from '@kiosco/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Eye, Printer, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Campo } from '@/components/campo'
import { Pagina } from '@/components/pagina'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { db } from '@/db/client'
import { guardarAjustes, leerConfig, type ConfigValores } from '@/db/repos/config'
import { useActor, usePuede } from '@/hooks/use-actor'
import { PAGINAS_CODIGOS } from '@/impresion/codificacion'
import { enviarAImpresora, listarImpresoras, mostrarVistaPrevia } from '@/impresion/servicio'
import { aEscPos, aTexto, paginaDePrueba } from '@/impresion/ticket'
import { mensajeError } from '@/lib/errores'
import { cn } from '@/lib/utils'

const STOCK_LABEL = {
  permitir: 'Permitir (sin aviso)',
  avisar: 'Avisar y dejar vender',
  bloquear: 'No dejar vender',
} as const
const REDONDEO_LABEL = (paso: number) => (paso === 0 ? 'Sin redondeo' : `A $${paso / 100}`)
const MODO_LABEL = { arriba: 'Hacia arriba', cercano: 'Al más cercano', abajo: 'Hacia abajo' }
const PAGINA_LABEL = { pc850: 'PC850 (con acentos)', sin_acentos: 'Sin acentos (ASCII)' }
const PREFIJOS = ['20', '21', '22', '23', '24', '25', '26', '27', '28', '29']

/** Editable copy: numbers that the user types as text stay text until saving. */
interface Formulario extends Omit<ConfigValores, 'descuento_tope_bps' | 'autobloqueo_min'> {
  descuento_tope: string
  autobloqueo: string
}

const aFormulario = (c: ConfigValores): Formulario => {
  const { descuento_tope_bps, autobloqueo_min, ...resto } = c
  return {
    ...resto,
    descuento_tope: formatPorcentajeInput(descuento_tope_bps),
    autobloqueo: String(autobloqueo_min),
  }
}

export function AjustesPage() {
  const config = useQuery({ queryKey: ['config'], queryFn: () => leerConfig(db) })
  if (!config.data) return null
  return <FormularioAjustes key={JSON.stringify(config.data)} inicial={config.data} />
}

function FormularioAjustes({ inicial }: { inicial: ConfigValores }) {
  const actor = useActor()
  // Each section is editable only with its permission (the repository checks it again
  // per changed key): impresora/ancho → admin, dueño, encargado; caja → admin, dueño;
  // caracteres, cajón y balanza → admin.
  const puedeCaja = usePuede('ajustes.caja')
  const puedeAvanzados = usePuede('ajustes.avanzados')
  const queryClient = useQueryClient()
  const [f, setF] = useState(() => aFormulario(inicial))
  const [errores, setErrores] = useState<Partial<Record<keyof Formulario, string>>>({})
  const [guardando, setGuardando] = useState(false)
  const impresoras = useQuery({ queryKey: ['impresoras'], queryFn: listarImpresoras, retry: false })

  const set = <K extends keyof Formulario>(k: K, v: Formulario[K]) => {
    setF((p) => ({ ...p, [k]: v }))
    setErrores((p) => ({ ...p, [k]: undefined }))
  }
  const setBalanza = (cambios: Partial<ConfigBalanza>) =>
    setF((p) => ({ ...p, balanza: { ...p.balanza, ...cambios } }))

  const guardar = async () => {
    const tope = parsePorcentaje(f.descuento_tope || '0')
    const autobloqueo = /^\d+$/.test(f.autobloqueo.trim()) ? Number(f.autobloqueo) : null
    const e: typeof errores = {}
    if (tope === null || tope > 10_000) e.descuento_tope = 'Porcentaje entre 0 y 100'
    if (autobloqueo === null || autobloqueo > 240) e.autobloqueo = 'Minutos entre 0 y 240'
    if (Object.keys(e).length) return setErrores(e)

    setGuardando(true)
    try {
      const cambios = await guardarAjustes(db, actor, {
        stock_negativo: f.stock_negativo,
        descuento_tope_bps: tope ?? 0,
        autobloqueo_min: autobloqueo ?? 0,
        redondeo_paso: f.redondeo_paso,
        redondeo_modo: f.redondeo_modo,
        impresora: f.impresora,
        ancho_ticket: f.ancho_ticket,
        balanza: f.balanza,
        impresion_modo: f.impresion_modo,
        pagina_codigos: f.pagina_codigos,
        ticket_pie: f.ticket_pie,
        cajon_al_cobrar_efectivo: f.cajon_al_cobrar_efectivo,
      })
      await queryClient.invalidateQueries({ queryKey: ['config'] })
      toast.success(
        cambios.length ? `Ajustes guardados (${cambios.length} cambios)` : 'No había cambios',
      )
    } catch (err) {
      toast.error(mensajeError(err))
    } finally {
      setGuardando(false)
    }
  }

  const prueba = paginaDePrueba(f.ancho_ticket, f.impresora ?? '(sin impresora)')
  const imprimirPrueba = async () => {
    if (!f.impresora) return toast.error('Elegí una impresora')
    try {
      const bytes = aEscPos(prueba, { ancho: f.ancho_ticket, pagina: f.pagina_codigos })
      await enviarAImpresora(f.impresora, bytes, 'Prueba de impresión')
      toast.success('Página de prueba enviada')
    } catch (e) {
      toast.error(`No se pudo imprimir: ${mensajeError(e)}`, {
        action: {
          label: 'Ver vista previa',
          onClick: () =>
            mostrarVistaPrevia({ texto: aTexto(prueba, f.ancho_ticket), ancho: f.ancho_ticket }),
        },
      })
    }
  }

  return (
    <Pagina
      titulo="Ajustes"
      descripcion="Cada cambio queda registrado con el valor anterior y el nuevo."
      acciones={
        <Button onClick={() => void guardar()} disabled={guardando}>
          {guardando ? 'Guardando…' : 'Guardar cambios'}
        </Button>
      }
    >
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Printer className="size-4" /> Impresora de tickets
            </CardTitle>
            <CardDescription>
              Impresora térmica instalada en Windows (modo RAW). En otros sistemas solo hay vista
              previa.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Campo
              id="impresora"
              label="Impresora"
              ayuda={
                impresoras.isError
                  ? mensajeError(impresoras.error)
                  : impresoras.data?.length === 0
                    ? 'No hay impresoras instaladas'
                    : undefined
              }
            >
              <div className="flex gap-2">
                {impresoras.data?.length ? (
                  <Select value={f.impresora ?? ''} onValueChange={(v) => set('impresora', v)}>
                    <SelectTrigger id="impresora" className="w-full">
                      <SelectValue placeholder="Elegí una impresora" />
                    </SelectTrigger>
                    <SelectContent>
                      {[
                        ...new Set([...(f.impresora ? [f.impresora] : []), ...impresoras.data]),
                      ].map((i) => (
                        <SelectItem key={i} value={i}>
                          {i}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id="impresora"
                    placeholder="Nombre de la impresora en Windows"
                    value={f.impresora ?? ''}
                    onChange={(e) => set('impresora', e.target.value || null)}
                  />
                )}
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Buscar impresoras"
                  onClick={() => void impresoras.refetch()}
                >
                  <RefreshCw className={cn(impresoras.isFetching && 'animate-spin')} />
                </Button>
              </div>
            </Campo>
            <div className="grid grid-cols-2 gap-4">
              <Campo id="ancho" label="Ancho del papel">
                <Select
                  value={String(f.ancho_ticket)}
                  onValueChange={(v) => set('ancho_ticket', Number(v) as 48 | 32)}
                >
                  <SelectTrigger id="ancho" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="48">80 mm (48 columnas)</SelectItem>
                    <SelectItem value="32">58 mm (32 columnas)</SelectItem>
                  </SelectContent>
                </Select>
              </Campo>
              <Campo id="pagina" label="Caracteres">
                <Select
                  value={f.pagina_codigos}
                  disabled={!puedeAvanzados}
                  onValueChange={(v) => set('pagina_codigos', v as Formulario['pagina_codigos'])}
                >
                  <SelectTrigger id="pagina" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAGINAS_CODIGOS.map((p) => (
                      <SelectItem key={p} value={p}>
                        {PAGINA_LABEL[p]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Campo>
            </div>
            <Campo id="modo" label="Ticket después de cobrar">
              <Select
                value={f.impresion_modo}
                disabled={!puedeCaja}
                onValueChange={(v) => set('impresion_modo', v as Formulario['impresion_modo'])}
              >
                <SelectTrigger id="modo" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="siempre">Imprimir siempre</SelectItem>
                  <SelectItem value="preguntar">Preguntar (Enter imprime, Esc no)</SelectItem>
                </SelectContent>
              </Select>
            </Campo>
            <Campo id="pie" label="Texto al pie del ticket (opcional)">
              <Input
                id="pie"
                maxLength={200}
                placeholder="¡Gracias por su compra!"
                disabled={!puedeCaja}
                value={f.ticket_pie ?? ''}
                onChange={(e) => set('ticket_pie', e.target.value || null)}
              />
            </Campo>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="cajon">Abrir el cajón al cobrar en efectivo</Label>
              <Switch
                id="cajon"
                checked={f.cajon_al_cobrar_efectivo}
                disabled={!puedeAvanzados}
                onCheckedChange={(v) => set('cajon_al_cobrar_efectivo', v)}
              />
            </div>
            <div className="flex gap-2 border-t pt-4">
              <Button
                variant="outline"
                onClick={() =>
                  mostrarVistaPrevia({
                    texto: aTexto(prueba, f.ancho_ticket),
                    ancho: f.ancho_ticket,
                  })
                }
              >
                <Eye /> Vista previa
              </Button>
              <Button variant="outline" onClick={() => void imprimirPrueba()}>
                <Printer /> Imprimir prueba
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Caja</CardTitle>
              {!puedeCaja && <CardDescription>Los cambia el dueño o el admin.</CardDescription>}
            </CardHeader>
            <CardContent>
              <fieldset disabled={!puedeCaja} className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <Campo
                    id="tope"
                    label="Descuento libre hasta (%)"
                    error={errores.descuento_tope}
                    ayuda="Por encima, un cajero necesita PIN de encargado."
                  >
                    <Input
                      id="tope"
                      inputMode="decimal"
                      value={f.descuento_tope}
                      onChange={(e) => set('descuento_tope', e.target.value)}
                    />
                  </Campo>
                  <Campo
                    id="autobloqueo"
                    label="Bloqueo por inactividad (min)"
                    error={errores.autobloqueo}
                    ayuda="0 = nunca."
                  >
                    <Input
                      id="autobloqueo"
                      inputMode="numeric"
                      value={f.autobloqueo}
                      onChange={(e) => set('autobloqueo', e.target.value)}
                    />
                  </Campo>
                </div>
                <Campo id="stock" label="Venta sin stock suficiente">
                  <Select
                    value={f.stock_negativo}
                    onValueChange={(v) => set('stock_negativo', v as Formulario['stock_negativo'])}
                  >
                    <SelectTrigger id="stock" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {POLITICAS_STOCK_NEGATIVO.map((p) => (
                        <SelectItem key={p} value={p}>
                          {STOCK_LABEL[p]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Campo>
                <div className="grid grid-cols-2 gap-4">
                  <Campo id="redondeo" label="Redondeo de precios">
                    <Select
                      value={String(f.redondeo_paso)}
                      onValueChange={(v) => set('redondeo_paso', Number(v))}
                    >
                      <SelectTrigger id="redondeo" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {PASOS_REDONDEO.map((p) => (
                          <SelectItem key={p} value={String(p)}>
                            {REDONDEO_LABEL(p)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Campo>
                  <Campo id="redondeo-modo" label="Dirección">
                    <Select
                      value={f.redondeo_modo}
                      disabled={f.redondeo_paso === 0}
                      onValueChange={(v) => set('redondeo_modo', v as Formulario['redondeo_modo'])}
                    >
                      <SelectTrigger id="redondeo-modo" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(['arriba', 'cercano', 'abajo'] as const).map((m) => (
                          <SelectItem key={m} value={m}>
                            {MODO_LABEL[m]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Campo>
                </div>
              </fieldset>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Balanza con etiquetas</CardTitle>
              <CardDescription>
                Códigos EAN-13 que empiezan con 20–29 y llevan el código del producto (PLU) y el
                peso o el precio. El PLU se carga como código de barras del producto (por kg).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <fieldset disabled={!puedeAvanzados} className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="balanza">Leer etiquetas de balanza</Label>
                  <Switch
                    id="balanza"
                    checked={f.balanza.habilitada}
                    onCheckedChange={(v) => setBalanza({ habilitada: v })}
                  />
                </div>
                {f.balanza.habilitada && (
                  <>
                    <div className="space-y-1.5">
                      <Label>Prefijos</Label>
                      <div className="flex flex-wrap gap-1.5">
                        {PREFIJOS.map((p) => {
                          const activo = f.balanza.prefijos.includes(p)
                          return (
                            <Button
                              key={p}
                              size="sm"
                              variant={activo ? 'default' : 'outline'}
                              className="font-mono"
                              aria-pressed={activo}
                              onClick={() =>
                                setBalanza({
                                  prefijos: activo
                                    ? f.balanza.prefijos.filter((x) => x !== p)
                                    : [...f.balanza.prefijos, p].sort(),
                                })
                              }
                            >
                              {p}
                            </Button>
                          )
                        })}
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-4">
                      <Campo id="plu" label="Dígitos del PLU">
                        <Select
                          value={String(f.balanza.largoPlu)}
                          onValueChange={(v) => setBalanza({ largoPlu: Number(v) as 4 | 5 })}
                        >
                          <SelectTrigger id="plu" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="5">5</SelectItem>
                            <SelectItem value="4">4</SelectItem>
                          </SelectContent>
                        </Select>
                      </Campo>
                      <Campo id="valor" label="La etiqueta trae">
                        <Select
                          value={f.balanza.tipo}
                          onValueChange={(v) => setBalanza({ tipo: v as ConfigBalanza['tipo'] })}
                        >
                          <SelectTrigger id="valor" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="peso">Peso (gramos)</SelectItem>
                            <SelectItem value="precio">Precio</SelectItem>
                          </SelectContent>
                        </Select>
                      </Campo>
                      <Campo id="decimales" label="Decimales del precio">
                        <Select
                          value={String(f.balanza.decimalesPrecio)}
                          disabled={f.balanza.tipo !== 'precio'}
                          onValueChange={(v) =>
                            setBalanza({ decimalesPrecio: Number(v) as 0 | 1 | 2 })
                          }
                        >
                          <SelectTrigger id="decimales" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="0">0 (pesos)</SelectItem>
                            <SelectItem value="1">1</SelectItem>
                            <SelectItem value="2">2 (centavos)</SelectItem>
                          </SelectContent>
                        </Select>
                      </Campo>
                    </div>
                  </>
                )}
              </fieldset>
            </CardContent>
          </Card>
        </div>
      </div>
    </Pagina>
  )
}
