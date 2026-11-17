/**
 * Cash register cart and payment rules. Pure and immutable: every operation returns a new
 * cart. Amounts in cents, quantities in thousandths, percentages in basis points.
 */
import { UNA_UNIDAD, subtotalItem, type Milesimas, type UnidadVenta } from './cantidad'
import type { MedioPago, PoliticaStockNegativo } from './dominio'
import { aplicarPorcentaje, type Centavos, type PuntosBasicos } from './money'

export interface ItemCarrito {
  /** Line id (UUID v7), becomes venta_items.id. */
  id: string
  productoId: string
  /** Name snapshot. */
  descripcion: string
  unidadVenta: UnidadVenta
  cantidad: Milesimas
  precioUnitario: Centavos
  /** Catalog price when the line price was changed with F9; null otherwise. */
  precioOriginal: Centavos | null
  /** Who authorized the price change (encargado/admin), if it needed authorization. */
  precioAutorizadoPor: string | null
  alicuotaIvaBps: PuntosBasicos
  controlaStock: boolean
}

export interface DescuentoVenta {
  tipo: 'porcentaje' | 'monto'
  /** Basis points for `porcentaje`, cents for `monto`. */
  valor: number
  autorizadoPor: string | null
}

export interface Carrito {
  items: ItemCarrito[]
  descuento: DescuentoVenta | null
}

export const CARRITO_VACIO: Carrito = { items: [], descuento: null }

/** What the cart needs from a product to sell it. */
export interface ProductoVendible {
  id: string
  nombre: string
  unidadVenta: UnidadVenta
  precioVenta: Centavos
  alicuotaIvaBps: PuntosBasicos
  controlaStock: boolean
}

/**
 * Adds a product. Units of the same product add up on the existing line (unless its price
 * was changed with F9); weighed products always get a new line.
 */
export function agregarItem(
  carrito: Carrito,
  producto: ProductoVendible,
  cantidad: Milesimas,
  nuevoId: () => string,
): { carrito: Carrito; itemId: string } {
  if (!Number.isSafeInteger(cantidad) || cantidad <= 0) throw new RangeError('Cantidad inválida')
  if (producto.unidadVenta === 'unidad') {
    const existente = carrito.items.find(
      (i) => i.productoId === producto.id && i.precioOriginal === null,
    )
    if (existente) {
      return {
        carrito: actualizarItem(carrito, existente.id, {
          cantidad: existente.cantidad + cantidad,
        }),
        itemId: existente.id,
      }
    }
  }
  const item: ItemCarrito = {
    id: nuevoId(),
    productoId: producto.id,
    descripcion: producto.nombre,
    unidadVenta: producto.unidadVenta,
    cantidad,
    precioUnitario: producto.precioVenta,
    precioOriginal: null,
    precioAutorizadoPor: null,
    alicuotaIvaBps: producto.alicuotaIvaBps,
    controlaStock: producto.controlaStock,
  }
  return { carrito: { ...carrito, items: [...carrito.items, item] }, itemId: item.id }
}

function actualizarItem(carrito: Carrito, itemId: string, cambios: Partial<ItemCarrito>): Carrito {
  if (!carrito.items.some((i) => i.id === itemId)) throw new Error('El ítem no está en la venta')
  return {
    ...carrito,
    items: carrito.items.map((i) => (i.id === itemId ? { ...i, ...cambios } : i)),
  }
}

export function cambiarCantidad(carrito: Carrito, itemId: string, cantidad: Milesimas): Carrito {
  if (!Number.isSafeInteger(cantidad) || cantidad <= 0) throw new RangeError('Cantidad inválida')
  const item = carrito.items.find((i) => i.id === itemId)
  if (item?.unidadVenta === 'unidad' && cantidad % UNA_UNIDAD !== 0) {
    throw new RangeError('Este producto se vende por unidad')
  }
  return actualizarItem(carrito, itemId, { cantidad })
}

/** `+` / `-` on a unit line. Never goes below 1 unit (removing is F8, which is audited). */
export function sumarUnidad(carrito: Carrito, itemId: string, delta: 1 | -1): Carrito {
  const item = carrito.items.find((i) => i.id === itemId)
  if (!item || item.unidadVenta !== 'unidad') return carrito
  const cantidad = item.cantidad + delta * UNA_UNIDAD
  return cantidad < UNA_UNIDAD ? carrito : actualizarItem(carrito, itemId, { cantidad })
}

export function quitarItem(carrito: Carrito, itemId: string): Carrito {
  return { ...carrito, items: carrito.items.filter((i) => i.id !== itemId) }
}

/** F9. Keeps the first catalog price in `precioOriginal` for the audit. */
export function cambiarPrecio(
  carrito: Carrito,
  itemId: string,
  precio: Centavos,
  autorizadoPor: string | null,
): Carrito {
  if (!Number.isSafeInteger(precio) || precio <= 0) throw new RangeError('Precio inválido')
  const item = carrito.items.find((i) => i.id === itemId)
  if (!item) throw new Error('El ítem no está en la venta')
  return actualizarItem(carrito, itemId, {
    precioUnitario: precio,
    precioOriginal: item.precioOriginal ?? item.precioUnitario,
    precioAutorizadoPor: autorizadoPor,
  })
}

export function aplicarDescuento(carrito: Carrito, descuento: DescuentoVenta | null): Carrito {
  return { ...carrito, descuento }
}

export const subtotalLinea = (i: ItemCarrito): Centavos =>
  subtotalItem(i.cantidad, i.precioUnitario)

export function montoDescuento(descuento: DescuentoVenta | null, subtotal: Centavos): Centavos {
  if (!descuento) return 0
  const monto =
    descuento.tipo === 'porcentaje' ? aplicarPorcentaje(subtotal, descuento.valor) : descuento.valor
  return Math.min(Math.max(monto, 0), subtotal)
}

export interface Totales {
  subtotal: Centavos
  descuento: Centavos
  total: Centavos
  /** Units count (weighed lines count as 1). */
  unidades: number
}

export function totales(carrito: Carrito): Totales {
  const subtotal = carrito.items.reduce((acc, i) => acc + subtotalLinea(i), 0)
  const descuento = montoDescuento(carrito.descuento, subtotal)
  const unidades = carrito.items.reduce(
    (acc, i) => acc + (i.unidadVenta === 'unidad' ? i.cantidad / UNA_UNIDAD : 1),
    0,
  )
  return { subtotal, descuento, total: subtotal - descuento, unidades }
}

/** Effective discount in basis points over the subtotal (to compare with the cap). */
export function descuentoEfectivoBps(descuento: DescuentoVenta, subtotal: Centavos): PuntosBasicos {
  if (descuento.tipo === 'porcentaje') return descuento.valor
  if (subtotal <= 0) return 0
  return Math.ceil((Math.min(descuento.valor, subtotal) * 10_000) / subtotal)
}

/** F6: above the configured cap a cajero needs an encargado/admin PIN. */
export function descuentoRequiereAutorizacion(
  descuento: DescuentoVenta,
  subtotal: Centavos,
  topeBps: PuntosBasicos,
): boolean {
  return descuentoEfectivoBps(descuento, subtotal) > topeBps
}

// ---------------------------------------------------------------------------
// Pagos
// ---------------------------------------------------------------------------

export interface PagoIngresado {
  medio: MedioPago
  /** Amount handed over (cash can exceed the total). */
  monto: Centavos
}

export interface PagoResuelto {
  medio: MedioPago
  /** Amount applied to the sale (> 0). */
  monto: Centavos
  vuelto: Centavos
}

export type ResultadoPagos =
  | { ok: true; pagos: PagoResuelto[]; vuelto: Centavos }
  | { ok: false; error: string; restante: Centavos }

/**
 * Validates the payments for `total`. Only cash can exceed it (the excess is the change,
 * taken from the last cash payment). Card/QR/transfer can't add up to more than the total.
 */
export function resolverPagos(total: Centavos, pagos: PagoIngresado[]): ResultadoPagos {
  const validos = pagos.filter((p) => p.monto > 0)
  const pagado = validos.reduce((acc, p) => acc + p.monto, 0)
  if (pagado < total) {
    return { ok: false, error: 'Falta cubrir el total', restante: total - pagado }
  }
  const noEfectivo = validos
    .filter((p) => p.medio !== 'efectivo')
    .reduce((acc, p) => acc + p.monto, 0)
  if (noEfectivo > total) {
    return {
      ok: false,
      error: 'Los pagos que no son en efectivo superan el total (no dan vuelto)',
      restante: 0,
    }
  }
  let vuelto = pagado - total
  const resueltos: PagoResuelto[] = validos.map((p) => ({ ...p, vuelto: 0 }))
  for (let i = resueltos.length - 1; i >= 0 && vuelto > 0; i--) {
    const p = resueltos[i]
    if (!p || p.medio !== 'efectivo') continue
    const v = Math.min(vuelto, p.monto)
    resueltos[i] = { ...p, monto: p.monto - v, vuelto: v }
    vuelto -= v
  }
  const vueltoTotal = resueltos.reduce((acc, p) => acc + p.vuelto, 0)
  // A cash payment fully returned as change wasn't needed at all.
  if (resueltos.some((p) => p.monto === 0)) {
    return { ok: false, error: 'Sobra un pago: el total ya estaba cubierto', restante: 0 }
  }
  return { ok: true, pagos: resueltos, vuelto: vueltoTotal }
}

// ---------------------------------------------------------------------------
// Stock
// ---------------------------------------------------------------------------

export type EvaluacionStock = 'ok' | 'aviso' | 'bloqueo'

/** `stock` is the current stock; `enVenta` the total quantity of the product in the cart. */
export function evaluarStock(
  politica: PoliticaStockNegativo,
  controlaStock: boolean,
  stock: Milesimas,
  enVenta: Milesimas,
): EvaluacionStock {
  if (!controlaStock || politica === 'permitir' || stock - enVenta >= 0) return 'ok'
  return politica === 'bloquear' ? 'bloqueo' : 'aviso'
}

/** Total quantity of a product across all cart lines. */
export const cantidadEnCarrito = (carrito: Carrito, productoId: string): Milesimas =>
  carrito.items.filter((i) => i.productoId === productoId).reduce((acc, i) => acc + i.cantidad, 0)

/** "3*7790895000997" → { cantidad: 3, codigo }. Whole units only. */
export function parseMultiplicador(entrada: string): { cantidad: number; resto: string } | null {
  const m = /^(\d{1,3})\s*\*\s*(.+)$/.exec(entrada.trim())
  if (!m) return null
  const cantidad = Number(m[1])
  return cantidad > 0 ? { cantidad, resto: (m[2] ?? '').trim() } : null
}
