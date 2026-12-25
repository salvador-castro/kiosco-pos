/**
 * Comanda: the order slip for a cash sale. Cash sales never go to ARCA, so instead of a
 * fiscal invoice (or the plain fiscal-looking ticket) they print this: the trade name, the
 * order number, the items to prepare and the amount paid. Same model as the ticket
 * (list of lines → ESC/POS and preview).
 */
import { MEDIO_PAGO_LABEL, numeroTicket } from '@kiosco/shared'
import {
  columnas,
  envolver,
  fechaTicket,
  lineasItemsYTotal,
  pesos,
  texto,
  tituloEmisor,
  type Linea,
  type OpcionesTicket,
  type VentaTicket,
} from './ticket'

export function armarComanda(v: VentaTicket, o: OpcionesTicket): Linea[] {
  const { ancho } = o
  const mitad = Math.floor(ancho / 2)
  const fecha = fechaTicket(v.venta.fecha, o.zonaHoraria)
  const out: Linea[] = []

  // Header: trade name and sede (no fiscal block — a comanda isn't a fiscal document).
  const titulo = tituloEmisor(v.emisor, v.comercio.nombre)
  for (const l of envolver(titulo, mitad)) out.push(texto(l, 'centro', { grande: true }))
  for (const l of envolver(`Sede ${v.sede.nombre}`, ancho)) out.push(texto(l, 'centro'))
  out.push({ tipo: 'blanco' })
  out.push(texto('COMANDA', 'centro', { grande: true, negrita: true }))
  if (o.reimpresion) out.push(texto('*** REIMPRESIÓN ***', 'centro', { negrita: true }))
  out.push({ tipo: 'separador' })

  for (const l of columnas(
    `Pedido ${numeroTicket(v.sede.codigo, v.caja.numero, v.venta.numero)}`,
    fecha,
    ancho,
  )) {
    out.push(texto(l))
  }
  for (const l of envolver(`${v.caja.nombre} · Atendió: ${v.cajero}`, ancho)) out.push(texto(l))
  out.push({ tipo: 'separador' })

  out.push(...lineasItemsYTotal(v, ancho))
  out.push({ tipo: 'blanco' })

  // Payments (a cash sale: cash and change).
  for (const p of v.pagos) {
    const entregado = p.monto + p.vuelto
    for (const l of columnas(MEDIO_PAGO_LABEL[p.medio], pesos(entregado), ancho)) out.push(texto(l))
  }
  const vuelto = v.pagos.reduce((acc, p) => acc + p.vuelto, 0)
  if (vuelto > 0) {
    for (const l of columnas('Su vuelto', pesos(vuelto), ancho))
      out.push(texto(l, 'izq', { negrita: true }))
  }

  if (o.pie?.trim()) {
    out.push({ tipo: 'blanco' })
    for (const l of envolver(o.pie, ancho)) out.push(texto(l, 'centro'))
  }
  return out
}
