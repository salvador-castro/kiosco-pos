import {
  antiguedadTurno,
  agregarItem,
  aplicarDescuento,
  can,
  cambiarCantidad,
  cambiarPrecio,
  cantidadEnCarrito,
  descuentoRequiereAutorizacion,
  evaluarStock,
  formatARS,
  formatCantidad,
  formatPesosInput,
  formatPorcentajeInput,
  newId,
  parseCantidad,
  parseMultiplicador,
  quitarItem,
  subtotalLinea,
  sumarUnidad,
  totales,
  UNA_UNIDAD,
  type Carrito,
  type PagoIngresado,
} from '@kiosco/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { DoorClosed, Inbox, ScanBarcode } from 'lucide-react'
import { useDeferredValue, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Confirmar } from '@/components/confirmar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { db } from '@/db/client'
import { CONFIG_VALORES_DEFAULT, leerConfig } from '@/db/repos/config'
import type { TurnoAbierto } from '@/db/repos/turnos'
import {
  buscarParaVenta,
  registrarCajonManual,
  registrarItemQuitado,
  registrarReimpresion,
  registrarVenta,
  sugerenciasCaja,
  ultimaVenta,
  type ProductoEnCaja,
} from '@/db/repos/ventas'
import { solicitarAutorizacion, useSolicitud } from '@/features/autorizacion/solicitud'
import { useActor } from '@/hooks/use-actor'
import { mensajeError } from '@/lib/errores'
import { cn } from '@/lib/utils'
import { actualizarCarrito, cancelarCarrito, useCarrito, vaciarCarrito } from '@/stores/carrito'
import { useSesion } from '@/stores/sesion'
import { abrirCajon, avisarErrorImpresion, imprimirVale, imprimirVenta } from '@/impresion/servicio'
import { IndicadorSync } from '@/features/sync/indicador-sync'
import { CierreTurnoDialog } from '@/features/turnos/cierre-dialog'
import { MovimientoDialog } from '@/features/turnos/movimiento-dialog'
import { CobroDialog } from './cobro-dialog'
import { DescuentoDialog, EntradaDialog } from './dialogos'
import { parsePrecio } from './parse'

/** Any modal open (own dialogs, authorization, crash recovery, window close). */
const hayDialogo = () =>
  !!useSolicitud.getState().solicitud ||
  !!document.querySelector('[role="dialog"], [role="alertdialog"]')

type Dialogo =
  | { tipo: 'peso'; producto: ProductoEnCaja }
  | { tipo: 'cantidad'; itemId: string }
  | { tipo: 'precio'; itemId: string }
  | { tipo: 'descuento' }
  | { tipo: 'cobro' }
  | { tipo: 'vale' }
  | { tipo: 'cancelar' }
  | { tipo: 'imprimir'; ventaId: string; cajon: boolean }
  | { tipo: 'movimiento' }
  | { tipo: 'cierre' }
  | null

interface UltimaVenta {
  numero: number
  total: number
  vuelto: number
}

const ATAJOS = [
  ['F2', 'Cobrar'],
  ['F3', 'Vale'],
  ['F4', 'Cantidad'],
  ['F6', 'Descuento'],
  ['F7', 'Retiro / ingreso'],
  ['F8', 'Quitar ítem'],
  ['F9', 'Cambiar precio'],
  ['F10', 'Reimprimir'],
  ['Esc', 'Cancelar venta'],
] as const

export function PantallaVenta({ turno }: { turno: TurnoAbierto }) {
  const actor = useActor()
  const perfil = useSesion((s) => s.perfil)
  const { carrito, seleccionId } = useCarrito()
  const queryClient = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const [entrada, setEntrada] = useState('')
  const [dialogo, setDialogo] = useState<Dialogo>(null)
  const [sugerida, setSugerida] = useState(0)
  const [ultima, setUltima] = useState<UltimaVenta | null>(null)

  const config = useQuery({ queryKey: ['config'], queryFn: () => leerConfig(db) })
  const cfg = config.data ?? CONFIG_VALORES_DEFAULT

  // Name autocomplete (not for barcodes / multiplied codes).
  const texto = useDeferredValue(entrada)
  const textoNombre = (parseMultiplicador(texto)?.resto ?? texto).trim()
  const buscaNombre = textoNombre.length >= 2 && !/^\d+$/.test(textoNombre)
  const sugerencias = useQuery({
    queryKey: ['sugerencias-caja', actor.sedeId, textoNombre],
    queryFn: () => sugerenciasCaja(db, actor.sedeId, textoNombre),
    enabled: buscaNombre,
  })
  const lista = buscaNombre ? (sugerencias.data ?? []) : []

  const t = totales(carrito)
  const seleccion = carrito.items.find((i) => i.id === seleccionId) ?? null
  const puedeAutorizar = can(perfil, 'caja.modificar_precio')

  const enfocar = () => requestAnimationFrame(() => inputRef.current?.focus())
  useEffect(() => {
    if (dialogo === null) enfocar()
  }, [dialogo])

  const guardar = (c: Carrito, seleccion?: string | null) =>
    actualizarCarrito(c, seleccion).catch((e: unknown) =>
      toast.error(`No se pudo guardar el carrito: ${mensajeError(e)}`),
    )

  /** Adds with the stock policy check. `cantidad` in thousandths. */
  const agregar = (p: ProductoEnCaja, cantidad: number) => {
    // Always the latest cart: scans can resolve out of render order.
    const carrito = useCarrito.getState().carrito
    const total = cantidadEnCarrito(carrito, p.id) + cantidad
    const ev = evaluarStock(cfg.stock_negativo, p.controlaStock, p.stock, total)
    if (ev === 'bloqueo') {
      toast.error(`Sin stock de ${p.nombre} (hay ${formatCantidad(p.stock, p.unidadVenta)})`)
      return
    }
    if (ev === 'aviso') {
      toast.warning(
        `${p.nombre}: el stock queda en ${formatCantidad(p.stock - total, p.unidadVenta)}`,
      )
    }
    const r = agregarItem(carrito, p, cantidad, newId)
    setUltima(null)
    void guardar(r.carrito, r.itemId)
  }

  /** `cantidad` null → 1 unit, or ask the weight for kg products. */
  const elegir = (p: ProductoEnCaja, unidades: number, cantidad: number | null) => {
    setSugerida(0)
    if (cantidad !== null) return agregar(p, cantidad)
    if (p.unidadVenta === 'kg') return setDialogo({ tipo: 'peso', producto: p })
    agregar(p, unidades * UNA_UNIDAD)
  }

  const alEnter = async () => {
    const valor = entrada.trim()
    if (!valor) return
    // Clear right away: the scanner may type the next code before this search resolves.
    const sugerencia = lista[sugerida]
    setEntrada('')
    const mult = parseMultiplicador(valor)
    const unidades = mult?.cantidad ?? 1
    const resto = mult?.resto ?? valor
    if (/^\d+$/.test(resto)) {
      const r = await buscarParaVenta(db, actor.sedeId, resto, cfg.balanza)
      if (r.tipo === 'producto') return elegir(r.producto, unidades, r.cantidad)
      toast.error(
        r.tipo === 'inactivo'
          ? `${r.nombre} está desactivado`
          : `No existe un producto con el código ${resto}`,
      )
      return
    }
    if (sugerencia) elegir(sugerencia, unidades, null)
    else toast.error(`Ningún producto coincide con "${resto}"`)
  }

  const quitar = async () => {
    if (!seleccion) return
    try {
      await registrarItemQuitado(db, actor, seleccion)
      await guardar(quitarItem(useCarrito.getState().carrito, seleccion.id))
    } catch (e) {
      toast.error(mensajeError(e))
    }
  }

  // Guards against a double Enter registering the same sale twice.
  const cobrando = useRef(false)
  const cobrar = async (pagos: PagoIngresado[]) => {
    if (cobrando.current) return
    cobrando.current = true
    try {
      const r = await registrarVenta(db, actor, {
        carrito,
        pagos,
        politicaStock: cfg.stock_negativo,
      })
      vaciarCarrito()
      setUltima({ numero: r.numero, total: r.total, vuelto: r.vuelto })
      const cajon =
        cfg.cajon_al_cobrar_efectivo && pagos.some((p) => p.medio === 'efectivo' && p.monto > 0)
      // All in vale: it's credit paid another day, outside ARCA, so the vale is the only paper
      // (it carries the order and the signature). Nothing else prints, now or at collection.
      const soloVale = pagos.every((p) => p.medio === 'vale')
      // A non-cash payment (débito/transferencia) makes the sale fiscal: the invoice must come
      // out on its own, without the "¿imprimir?" prompt and whatever the print mode is.
      const facturable = pagos.some((p) => p.medio !== 'efectivo' && p.medio !== 'vale')
      if (soloVale) {
        setDialogo(null)
      } else if (facturable || cfg.impresion_modo === 'siempre') {
        setDialogo(null)
        imprimirTicket(r.id, cajon)
      } else {
        setDialogo({ tipo: 'imprimir', ventaId: r.id, cajon })
      }
      // The vale is always printed: it's the paper the customer signs.
      if (r.valeId) imprimirValeVenta(r.id)
      void queryClient.invalidateQueries({ queryKey: ['estado-cola'] })
      void queryClient.invalidateQueries({ queryKey: ['productos'] })
    } catch (e) {
      toast.error(mensajeError(e))
    } finally {
      cobrando.current = false
    }
  }

  /** Never undoes the sale: on failure, an error toast with preview and retry. */
  const imprimirTicket = (ventaId: string, cajon: boolean, reimpresion = false) => {
    void imprimirVenta(ventaId, { abrirCajon: cajon, reimpresion }).then((r) => {
      if (!r.ok) avisarErrorImpresion(r, () => imprimirTicket(ventaId, false, reimpresion))
      if (r.facturaPendiente && !reimpresion) {
        toast.info(
          'La factura todavía no está autorizada: salió el ticket y la factura se imprime cuando ARCA responda',
        )
      }
      void queryClient.invalidateQueries({ queryKey: ['impresiones-fiscales'] })
    })
  }

  const imprimirValeVenta = (ventaId: string) => {
    void imprimirVale(ventaId).then((r) => {
      if (!r.ok) avisarErrorImpresion(r, () => imprimirValeVenta(ventaId))
    })
  }

  /** F10: reprint the last sale of this caja (audited). */
  const reimprimir = async () => {
    try {
      const v = await ultimaVenta(db, actor.cajaId)
      if (!v) return toast.info('Todavía no hay ventas para reimprimir')
      await registrarReimpresion(db, actor, v)
      imprimirTicket(v.id, false, true)
      toast.info(`Reimprimiendo la venta #${v.numero}`)
    } catch (e) {
      toast.error(mensajeError(e))
    }
  }

  /** Manual drawer opening (no sale): encargado/admin PIN, always audited. */
  const abrirCajonManual = async () => {
    try {
      let autorizadoPor = perfil?.id ?? null
      if (!puedeAutorizar) {
        const enc = await solicitarAutorizacion('Abrir el cajón sin una venta.')
        if (!enc) return enfocar()
        autorizadoPor = enc.id
      }
      if (!autorizadoPor) return
      await registrarCajonManual(db, actor, autorizadoPor)
      const r = await abrirCajon()
      if (!r.ok) avisarErrorImpresion(r)
      enfocar()
    } catch (e) {
      toast.error(mensajeError(e))
    }
  }

  // Keyboard: function keys, +/-, arrows. Ignored while any dialog is open.
  const teclas = useRef<(e: KeyboardEvent) => void>(() => undefined)
  useEffect(() => {
    teclas.current = (e: KeyboardEvent) => {
      if (e.defaultPrevented || dialogo !== null || hayDialogo()) return
      const hayItems = carrito.items.length > 0
      const idx = carrito.items.findIndex((i) => i.id === seleccionId)
      switch (e.key) {
        case 'F2':
          if (hayItems) setDialogo({ tipo: 'cobro' })
          break
        case 'F3':
          if (hayItems) setDialogo({ tipo: 'vale' })
          break
        case 'F4':
          if (seleccion) setDialogo({ tipo: 'cantidad', itemId: seleccion.id })
          break
        case 'F6':
          if (hayItems) setDialogo({ tipo: 'descuento' })
          break
        case 'F7':
          setDialogo({ tipo: 'movimiento' })
          break
        case 'F8':
          void quitar()
          break
        case 'F9':
          if (seleccion) setDialogo({ tipo: 'precio', itemId: seleccion.id })
          break
        case 'F10':
          void reimprimir()
          break
        case 'Escape':
          if (entrada) setEntrada('')
          else if (hayItems) setDialogo({ tipo: 'cancelar' })
          break
        case 'ArrowUp':
        case 'ArrowDown': {
          const d = e.key === 'ArrowUp' ? -1 : 1
          if (lista.length) setSugerida((s) => (s + d + lista.length) % lista.length)
          else if (hayItems) {
            const n = Math.min(Math.max(idx + d, 0), carrito.items.length - 1)
            useCarrito.setState({ seleccionId: carrito.items[n]?.id ?? null })
          }
          break
        }
        case '+':
        case '-':
          // Only with an empty input: otherwise they're part of what's being typed.
          if (entrada || !seleccion) return
          void guardar(
            sumarUnidad(useCarrito.getState().carrito, seleccion.id, e.key === '+' ? 1 : -1),
          )
          break
        default:
          return
      }
      e.preventDefault()
    }
  })
  useEffect(() => {
    const h = (e: KeyboardEvent) => teclas.current(e)
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  const itemDialogo =
    dialogo && 'itemId' in dialogo ? carrito.items.find((i) => i.id === dialogo.itemId) : undefined

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="grid min-h-0 flex-1 grid-cols-[1fr_20rem]">
        {/* Left: scan input + items */}
        <section className="flex min-h-0 flex-col gap-3 p-4">
          <div className="relative">
            <ScanBarcode className="absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={inputRef}
              autoFocus
              aria-label="Escanear o buscar producto"
              placeholder="Escaneá un código o escribí el nombre (3*código para varias unidades)"
              className="h-12 pl-11 text-lg"
              value={entrada}
              onChange={(e) => {
                setEntrada(e.target.value)
                setSugerida(0)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void alEnter()
                }
              }}
              onBlur={() => {
                // Keep the focus on the scanner input unless a dialog took it.
                setTimeout(() => {
                  if (dialogo === null && !hayDialogo()) enfocar()
                }, 0)
              }}
            />
            {lista.length > 0 && (
              <ul
                className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-lg border bg-popover shadow-lg"
                role="listbox"
              >
                {lista.map((p, i) => (
                  <li
                    key={p.id}
                    role="option"
                    aria-selected={i === sugerida}
                    className={cn(
                      'flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm',
                      i === sugerida && 'bg-accent',
                    )}
                    onMouseDown={(e) => {
                      e.preventDefault()
                      const unidades = parseMultiplicador(entrada)?.cantidad ?? 1
                      setEntrada('')
                      elegir(p, unidades, null)
                    }}
                  >
                    <span>{p.nombre}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {formatARS(p.precioVenta)}
                      {p.unidadVenta === 'kg' && ' /kg'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border">
            {carrito.items.length === 0 ? (
              <div className="flex h-full items-center justify-center p-6 text-center text-muted-foreground">
                {ultima ? (
                  <div className="space-y-1">
                    <p className="text-sm">Venta #{ultima.numero} registrada</p>
                    <p className="text-2xl font-semibold text-foreground">
                      Total {formatARS(ultima.total)}
                    </p>
                    {ultima.vuelto > 0 && (
                      <p className="text-4xl font-bold text-primary">
                        Vuelto {formatARS(ultima.vuelto)}
                      </p>
                    )}
                  </div>
                ) : (
                  'Escaneá un producto para empezar'
                )}
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Producto</th>
                    <th className="px-3 py-2 text-right font-medium">Cantidad</th>
                    <th className="px-3 py-2 text-right font-medium">Precio</th>
                    <th className="px-3 py-2 text-right font-medium">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {carrito.items.map((i) => (
                    <tr
                      key={i.id}
                      aria-selected={i.id === seleccionId}
                      className={cn(
                        'cursor-pointer border-t',
                        i.id === seleccionId && 'bg-accent font-medium',
                      )}
                      onClick={() => {
                        useCarrito.setState({ seleccionId: i.id })
                        enfocar()
                      }}
                    >
                      <td className="px-3 py-2">{i.descripcion}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatCantidad(i.cantidad, i.unidadVenta)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {i.precioOriginal !== null && (
                          <span className="mr-1.5 text-xs text-muted-foreground line-through">
                            {formatARS(i.precioOriginal)}
                          </span>
                        )}
                        {formatARS(i.precioUnitario)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatARS(subtotalLinea(i))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* Right: totals + shortcuts */}
        <aside className="flex min-h-0 flex-col gap-4 border-l p-4">
          <div className="space-y-1 rounded-lg bg-muted p-4">
            <div className="flex justify-between text-sm text-muted-foreground">
              <span>Subtotal</span>
              <span className="tabular-nums">{formatARS(t.subtotal)}</span>
            </div>
            {t.descuento > 0 && (
              <div className="flex justify-between text-sm text-muted-foreground">
                <span>
                  Descuento
                  {carrito.descuento?.tipo === 'porcentaje' &&
                    ` ${formatPorcentajeInput(carrito.descuento.valor)}%`}
                </span>
                <span className="tabular-nums">−{formatARS(t.descuento)}</span>
              </div>
            )}
            <p className="pt-2 text-xs text-muted-foreground">Total</p>
            <p className="text-4xl font-bold tabular-nums">{formatARS(t.total)}</p>
            <p className="text-xs text-muted-foreground">
              {t.unidades} {t.unidades === 1 ? 'unidad' : 'unidades'}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {ATAJOS.map(([tecla, label]) => (
              <Button
                key={tecla}
                variant={tecla === 'F2' ? 'default' : 'outline'}
                className={cn('h-auto flex-col gap-0.5 py-2', tecla === 'F2' && 'col-span-2 py-3')}
                onClick={() =>
                  window.dispatchEvent(
                    new KeyboardEvent('keydown', { key: tecla === 'Esc' ? 'Escape' : tecla }),
                  )
                }
              >
                <span className="font-mono text-xs opacity-70">{tecla}</span>
                {label}
              </Button>
            ))}
          </div>
          <Button variant="ghost" size="sm" onClick={() => void abrirCajonManual()}>
            <Inbox /> Abrir cajón
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="mt-auto"
            onClick={() => {
              if (carrito.items.length > 0) {
                toast.error('Hay una venta en curso: cobrala o cancelala antes de cerrar el turno')
                return
              }
              setDialogo({ tipo: 'cierre' })
            }}
          >
            <DoorClosed /> Cerrar turno
          </Button>
          <p className="text-xs text-muted-foreground">
            ↑/↓ elegir ítem · <kbd>+</kbd>/<kbd>-</kbd> cantidad · Ctrl+L bloquear
          </p>
        </aside>
      </div>

      <footer className="flex items-center gap-4 border-t px-4 py-1.5 text-xs text-muted-foreground">
        <span>
          Turno #{turno.numero} · {turno.abiertoPor} · abierto{' '}
          {antiguedadTurno(new Date(turno.abiertoEn), new Date()).texto}
        </span>
        <IndicadorSync className="ml-auto" />
      </footer>

      {dialogo?.tipo === 'peso' && (
        <EntradaDialog
          titulo={dialogo.producto.nombre}
          descripcion={`${formatARS(dialogo.producto.precioVenta)} por kg`}
          etiqueta="Peso"
          sufijo="kg"
          parse={(txt) => {
            const v = parseCantidad(txt, 'kg')
            return v ? { ok: true, valor: v } : { ok: false, error: 'Peso inválido (ej.: 0,250)' }
          }}
          onConfirmar={(cantidad) => {
            agregar(dialogo.producto, cantidad)
            setDialogo(null)
          }}
          onCerrar={() => setDialogo(null)}
        />
      )}

      {dialogo?.tipo === 'cantidad' && itemDialogo && (
        <EntradaDialog
          titulo={itemDialogo.descripcion}
          etiqueta={itemDialogo.unidadVenta === 'kg' ? 'Peso' : 'Cantidad'}
          sufijo={itemDialogo.unidadVenta === 'kg' ? 'kg' : 'u.'}
          inicial={formatCantidad(itemDialogo.cantidad, itemDialogo.unidadVenta).replace(
            /\s*kg$/,
            '',
          )}
          parse={(txt) => {
            const v = parseCantidad(txt, itemDialogo.unidadVenta)
            return v
              ? { ok: true, valor: v }
              : {
                  ok: false,
                  error:
                    itemDialogo.unidadVenta === 'kg'
                      ? 'Peso inválido'
                      : 'Cantidad entera mayor a 0',
                }
          }}
          onConfirmar={(cantidad) => {
            void guardar(cambiarCantidad(useCarrito.getState().carrito, itemDialogo.id, cantidad))
            setDialogo(null)
          }}
          onCerrar={() => setDialogo(null)}
        />
      )}

      {dialogo?.tipo === 'precio' && itemDialogo && (
        <EntradaDialog
          titulo={`Precio de ${itemDialogo.descripcion}`}
          descripcion={
            puedeAutorizar
              ? 'El cambio queda registrado.'
              : 'Requiere autorización de un encargado. El cambio queda registrado.'
          }
          etiqueta={itemDialogo.unidadVenta === 'kg' ? 'Precio por kg' : 'Precio unitario'}
          sufijo="$"
          inicial={formatPesosInput(itemDialogo.precioUnitario)}
          parse={parsePrecio}
          onConfirmar={(precio) => {
            setDialogo(null)
            void (async () => {
              let autorizadoPor: string | null = null
              if (!puedeAutorizar) {
                const enc = await solicitarAutorizacion(
                  `Cambiar el precio de ${itemDialogo.descripcion} a ${formatARS(precio)}.`,
                )
                if (!enc) return enfocar()
                autorizadoPor = enc.id
              }
              await guardar(
                cambiarPrecio(useCarrito.getState().carrito, itemDialogo.id, precio, autorizadoPor),
              )
              enfocar()
            })()
          }}
          onCerrar={() => setDialogo(null)}
        />
      )}

      {dialogo?.tipo === 'descuento' && (
        <DescuentoDialog
          subtotal={t.subtotal}
          actual={carrito.descuento}
          topeBps={cfg.descuento_tope_bps}
          onConfirmar={(d) => {
            setDialogo(null)
            void (async () => {
              if (!d) return guardar(aplicarDescuento(useCarrito.getState().carrito, null))
              let autorizadoPor: string | null = null
              const desc = { ...d, autorizadoPor }
              if (
                !puedeAutorizar &&
                descuentoRequiereAutorizacion(desc, t.subtotal, cfg.descuento_tope_bps)
              ) {
                const enc = await solicitarAutorizacion(
                  `Aplicar un descuento de ${d.tipo === 'porcentaje' ? `${formatPorcentajeInput(d.valor)}%` : formatARS(d.valor)} sobre ${formatARS(t.subtotal)}.`,
                )
                if (!enc) return enfocar()
                autorizadoPor = enc.id
              }
              await guardar(
                aplicarDescuento(useCarrito.getState().carrito, { ...d, autorizadoPor }),
              )
              enfocar()
            })()
          }}
          onCerrar={() => setDialogo(null)}
        />
      )}

      {dialogo?.tipo === 'movimiento' && (
        <MovimientoDialog turno={turno} onCerrar={() => setDialogo(null)} />
      )}

      {dialogo?.tipo === 'cierre' && (
        <CierreTurnoDialog turno={turno} onCerrar={() => setDialogo(null)} />
      )}

      {dialogo?.tipo === 'cobro' && (
        <CobroDialog total={t.total} onConfirmar={cobrar} onCerrar={() => setDialogo(null)} />
      )}

      <Confirmar
        abierto={dialogo?.tipo === 'imprimir'}
        titulo="¿Imprimir el ticket?"
        descripcion="Enter imprime; Esc sigue sin ticket."
        accion="Imprimir (Enter)"
        cancelar="Sin ticket (Esc)"
        onConfirmar={() => {
          if (dialogo?.tipo === 'imprimir') imprimirTicket(dialogo.ventaId, dialogo.cajon)
          setDialogo(null)
        }}
        onCerrar={() => {
          // No ticket, but a cash sale still opens the drawer.
          if (dialogo?.tipo === 'imprimir' && dialogo.cajon) {
            void abrirCajon().then((r) => !r.ok && avisarErrorImpresion(r))
          }
          setDialogo(null)
        }}
      />

      <Confirmar
        abierto={dialogo?.tipo === 'vale'}
        titulo="¿Dejar la venta en vale?"
        descripcion={`Se registra la venta por ${formatARS(t.total)} sin cobrar y se imprime el vale para firmar.`}
        accion="Hacer vale (Enter)"
        cancelar="Volver (Esc)"
        onConfirmar={() => void cobrar([{ medio: 'vale', monto: t.total }])}
        onCerrar={() => setDialogo(null)}
      />

      <Confirmar
        abierto={dialogo?.tipo === 'cancelar'}
        titulo="¿Cancelar la venta?"
        descripcion={`Se descartan ${carrito.items.length} ítem${carrito.items.length === 1 ? '' : 's'} por ${formatARS(t.total)}. Queda registrado.`}
        accion="Cancelar venta"
        destructivo
        onConfirmar={() => {
          cancelarCarrito('cancelada')
            .then(() => setUltima(null))
            .catch((e: unknown) => toast.error(mensajeError(e)))
            .finally(() => setDialogo(null))
        }}
        onCerrar={() => setDialogo(null)}
      />
    </div>
  )
}
