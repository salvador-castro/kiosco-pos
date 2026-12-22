/**
 * Vale on paper: the copy the customer signs and the kiosk keeps until it's paid, and the
 * receipt handed out when it's paid (fully or in part).
 */
import { MEDIO_PAGO_LABEL, numeroTicket, type MedioPago } from '@kiosco/shared'
import {
  columnas,
  envolver,
  fechaTicket,
  lineasItemsYTotal,
  pesos,
  texto,
  tituloEmisor,
  type Linea,
  type VentaTicket,
} from './ticket'
import { cabecera, type CabeceraImpresion } from './z'

export interface OpcionesVale {
  ancho: number
  /** Only for tests; the app prints in the machine's local time. */
  zonaHoraria?: string
}

const raya = (etiqueta: string, ancho: number): Linea =>
  texto(`${etiqueta}: ${'_'.repeat(Math.max(ancho - etiqueta.length - 2, 10))}`)

/** The vale to sign: the sale, what was paid now and what is owed. */
export function armarVale(v: VentaTicket, o: OpcionesVale): Linea[] {
  const { ancho } = o
  const mitad = Math.floor(ancho / 2)
  const debe = v.pagos.filter((p) => p.medio === 'vale').reduce((s, p) => s + p.monto, 0)
  const pagado = v.pagos.filter((p) => p.medio !== 'vale')
  const out: Linea[] = []

  for (const l of envolver(tituloEmisor(v.emisor, v.comercio.nombre), mitad)) {
    out.push(texto(l, 'centro', { grande: true }))
  }
  for (const l of envolver(`Sede ${v.sede.nombre}`, ancho)) out.push(texto(l, 'centro'))
  out.push({ tipo: 'blanco' }, texto('VALE', 'centro', { grande: true, negrita: true }))
  out.push(texto('NO VÁLIDO COMO FACTURA', 'centro'))
  out.push({ tipo: 'separador' })
  for (const l of columnas(
    `N° ${numeroTicket(v.sede.codigo, v.caja.numero, v.venta.numero)}`,
    fechaTicket(v.venta.fecha, o.zonaHoraria),
    ancho,
  )) {
    out.push(texto(l))
  }
  for (const l of envolver(`${v.caja.nombre} · Atendió: ${v.cajero}`, ancho)) out.push(texto(l))
  out.push({ tipo: 'separador' })
  out.push(...lineasItemsYTotal(v, ancho))

  if (pagado.length) {
    out.push({ tipo: 'blanco' })
    for (const p of pagado) {
      for (const l of columnas(`Pagó (${MEDIO_PAGO_LABEL[p.medio]})`, pesos(p.monto), ancho)) {
        out.push(texto(l))
      }
    }
  }
  for (const l of columnas('DEBE', pesos(debe), mitad)) {
    out.push(texto(l, 'izq', { grande: true, negrita: true }))
  }

  out.push({ tipo: 'blanco' }, { tipo: 'blanco' }, raya('Firma', ancho))
  out.push({ tipo: 'blanco' }, raya('Aclaración', ancho))
  out.push({ tipo: 'blanco' })
  for (const l of envolver('Se paga en cualquier caja con el número de este vale.', ancho)) {
    out.push(texto(l, 'centro'))
  }
  return out
}

export interface CobroValeImpresion {
  numero: string
  monto: number
  medio: MedioPago
  /** Still owed after this payment. */
  pendiente: number
  empleado: string
  fecha: string
}

/** Receipt for a vale payment. */
export function armarComprobanteCobroVale(
  c: CobroValeImpresion,
  cab: CabeceraImpresion,
  o: OpcionesVale,
): Linea[] {
  const { ancho } = o
  const mitad = Math.floor(ancho / 2)
  const out: Linea[] = [...cabecera(cab, 'PAGO DE VALE', ancho), { tipo: 'separador' }]
  for (const l of columnas(`Vale N° ${c.numero}`, fechaTicket(c.fecha, o.zonaHoraria), ancho)) {
    out.push(texto(l))
  }
  for (const l of columnas('PAGÓ', pesos(c.monto), mitad)) {
    out.push(texto(l, 'izq', { grande: true, negrita: true }))
  }
  for (const l of columnas('Medio', MEDIO_PAGO_LABEL[c.medio], ancho)) out.push(texto(l))
  for (const l of columnas(
    c.pendiente > 0 ? 'Queda debiendo' : 'Vale pagado',
    c.pendiente > 0 ? pesos(c.pendiente) : 'sí',
    ancho,
  )) {
    out.push(texto(l, 'izq', { negrita: true }))
  }
  for (const l of envolver(`Cobró: ${c.empleado}`, ancho)) out.push(texto(l))
  out.push(texto('NO VÁLIDO COMO FACTURA', 'centro'))
  return out
}
