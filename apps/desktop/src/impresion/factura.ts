/**
 * Fiscal ticket: the sale's invoice (or credit note) authorized by ARCA, with its CAE and
 * the fiscal QR. Same model as the plain ticket (lines → ESC/POS and preview).
 */
import {
  esNotaCredito,
  LETRA_COMPROBANTE,
  leyendaIvaContenido,
  MEDIO_PAGO_LABEL,
  NOMBRE_COMPROBANTE,
  numeroComprobante,
  numeroTicket,
  urlQrFiscal,
  type TipoComprobante,
} from '@kiosco/shared'
import {
  columnas,
  envolver,
  fechaTicket,
  lineasEmisor,
  lineasItemsYTotal,
  pesos,
  texto,
  tituloEmisor,
  type Linea,
  type OpcionesTicket,
  type VentaTicket,
} from './ticket'

export interface ComprobanteTicket {
  ambiente: string
  cuit: string
  tipo: number
  puntoVenta: number
  numero: number
  /** yyyy-mm-dd */
  fecha: string
  total: number
  iva: number
  cae: string
  /** yyyy-mm-dd */
  caeVencimiento: string | null
  /** A credit note: the invoice it cancels. */
  asociado?: { tipo: number; puntoVenta: number; numero: number } | null
}

const fechaCorta = (isoFecha: string) => isoFecha.split('-').reverse().join('/')

/** "FACTURA B" / "NOTA DE CRÉDITO B" and its ARCA code. */
export function tituloComprobante(tipo: number) {
  const t = tipo as TipoComprobante
  const nombre = NOMBRE_COMPROBANTE[t] ?? `Comprobante ${tipo}`
  return {
    titulo: nombre.toUpperCase(),
    letra: LETRA_COMPROBANTE[t] ?? '',
    codigo: `Cód. ${String(tipo).padStart(3, '0')}`,
  }
}

export function armarFactura(v: VentaTicket, c: ComprobanteTicket, o: OpcionesTicket): Linea[] {
  const { ancho } = o
  const mitad = Math.floor(ancho / 2)
  const tipo = c.tipo as TipoComprobante
  const nc = esNotaCredito(tipo)
  const out: Linea[] = []

  // Issuer
  const titulo = tituloEmisor(v.emisor, v.comercio.nombre)
  for (const l of envolver(titulo, mitad)) out.push(texto(l, 'centro', { grande: true }))
  for (const l of lineasEmisor(v.emisor, titulo, ancho, v.sede.domicilio)) {
    out.push(texto(l, 'centro'))
  }
  for (const l of envolver(`Sede ${v.sede.nombre}`, ancho)) out.push(texto(l, 'centro'))
  if (v.sede.domicilio) {
    for (const l of envolver(v.sede.domicilio, ancho)) out.push(texto(l, 'centro'))
  }
  out.push({ tipo: 'separador' })

  // Voucher
  const t = tituloComprobante(c.tipo)
  for (const l of envolver(t.titulo, mitad)) {
    out.push(texto(l, 'centro', { grande: true, negrita: true }))
  }
  out.push(texto(t.codigo, 'centro'))
  if (c.ambiente !== 'produccion') {
    out.push(texto('*** PRUEBA (HOMOLOGACIÓN) ***', 'centro', { negrita: true }))
    out.push(texto('SIN VALIDEZ FISCAL', 'centro', { negrita: true }))
  }
  if (o.reimpresion) out.push(texto('*** REIMPRESIÓN ***', 'centro', { negrita: true }))
  for (const l of columnas(
    `Nº ${numeroComprobante(c.puntoVenta, c.numero)}`,
    fechaCorta(c.fecha),
    ancho,
  )) {
    out.push(texto(l, 'izq', { negrita: true }))
  }
  out.push(texto('A consumidor final'))
  if (nc && c.asociado) {
    const a = tituloComprobante(c.asociado.tipo)
    const nombre = NOMBRE_COMPROBANTE[c.asociado.tipo as TipoComprobante] ?? a.titulo
    for (const l of envolver(
      `Anula: ${nombre} ${numeroComprobante(c.asociado.puntoVenta, c.asociado.numero)}`,
      ancho,
    )) {
      out.push(texto(l))
    }
  }
  out.push({ tipo: 'separador' })
  for (const l of columnas(
    `Ticket ${numeroTicket(v.sede.codigo, v.caja.numero, v.venta.numero)}`,
    fechaTicket(v.venta.fecha, o.zonaHoraria),
    ancho,
  )) {
    out.push(texto(l))
  }
  for (const l of envolver(`${v.caja.nombre} · Atendió: ${v.cajero}`, ancho)) out.push(texto(l))
  out.push({ tipo: 'separador' })

  out.push(...lineasItemsYTotal(v, ancho))

  // Factura B to a consumer: the VAT it contains (Ley 27.743). C (monotributo) has none.
  if (t.letra === 'B') {
    out.push({ tipo: 'blanco' })
    for (const linea of leyendaIvaContenido(c.iva, pesos)) {
      for (const l of envolver(linea, ancho)) out.push(texto(l))
    }
  }

  if (!nc) {
    out.push({ tipo: 'blanco' })
    for (const p of v.pagos) {
      for (const l of columnas(MEDIO_PAGO_LABEL[p.medio], pesos(p.monto + p.vuelto), ancho)) {
        out.push(texto(l))
      }
    }
    const vuelto = v.pagos.reduce((acc, p) => acc + p.vuelto, 0)
    if (vuelto > 0) {
      for (const l of columnas('Su vuelto', pesos(vuelto), ancho)) {
        out.push(texto(l, 'izq', { negrita: true }))
      }
    }
  }

  // Authorization
  out.push({ tipo: 'separador' })
  out.push(texto(`CAE ${c.cae}`, 'centro', { negrita: true }))
  if (c.caeVencimiento) out.push(texto(`Vto. CAE ${fechaCorta(c.caeVencimiento)}`, 'centro'))
  out.push({
    tipo: 'qr',
    datos: urlQrFiscal({
      fecha: c.fecha,
      cuit: c.cuit,
      puntoVenta: c.puntoVenta,
      tipo,
      numero: c.numero,
      total: c.total,
      cae: c.cae,
    }),
  })
  out.push(texto('Comprobante autorizado por ARCA', 'centro'))

  if (o.pie?.trim()) {
    out.push({ tipo: 'blanco' })
    for (const l of envolver(o.pie, ancho)) out.push(texto(l, 'centro'))
  }
  return out
}
