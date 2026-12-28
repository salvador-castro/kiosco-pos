/**
 * Shift reports on paper (and their screen preview): Z of a shift, daily Z of a caja and
 * the cash withdrawal / deposit voucher. Same line model as the ticket.
 */
import { MEDIO_PAGO_LABEL, numeroTicket, type MedioPago } from '@kiosco/shared'
import type { MovimientoCajaFila, ResumenTurno } from '@/db/repos/turnos'
import {
  columnas,
  envolver,
  fechaTicket,
  lineasEmisor,
  pesos,
  texto,
  tituloEmisor,
  type Linea,
} from './ticket'

export interface CabeceraImpresion {
  comercio: string
  /** Who issues for this sede (see emisorDeLaSede): razón social and CUIT. */
  emisor: { razonSocial: string | null; cuit: string | null }
  sede: { nombre: string; codigo: string }
  caja: { nombre: string; numero: number }
}

export interface OpcionesZ {
  ancho: number
  /** When it's printed (footer). */
  impreso: Date
  /** Only for tests; the app uses the machine's local time. */
  zonaHoraria?: string
}

const signo = (n: number) => (n > 0 ? `+${pesos(n)}` : n < 0 ? `-${pesos(-n)}` : pesos(0))

export function cabecera(c: CabeceraImpresion, titulo: string, ancho: number): Linea[] {
  const mitad = Math.floor(ancho / 2)
  return [
    ...envolver(tituloEmisor(c.emisor, c.comercio), mitad).map((l) =>
      texto(l, 'centro', { grande: true }),
    ),
    ...lineasEmisor(
      {
        ...c.emisor,
        condicionIva: null,
        ingresosBrutos: null,
        domicilio: null,
        inicioActividades: null,
      },
      tituloEmisor(c.emisor, c.comercio),
      ancho,
    ).map((l) => texto(l, 'centro')),
    ...envolver(`Sede ${c.sede.nombre} · ${c.caja.nombre}`, ancho).map((l) => texto(l, 'centro')),
    { tipo: 'blanco' },
    ...envolver(titulo, ancho).map((l) => texto(l, 'centro', { negrita: true })),
  ]
}

const fila = (izq: string, der: string, ancho: number, extra = {}): Linea[] =>
  columnas(izq, der, ancho).map((l) => texto(l, 'izq', extra))

const MOVIMIENTO_LABEL = {
  retiro: 'Retiros',
  ingreso: 'Ingresos',
  retiro_cierre: 'Retiro al cierre',
} as const

const sumar = (xs: [unknown, number][]) => xs.reduce((s, [, v]) => s + v, 0)

function totalMovimientos(movs: MovimientoCajaFila[], tipo: MovimientoCajaFila['tipo']) {
  return movs.filter((m) => m.tipo === tipo).reduce((s, m) => s + m.monto, 0)
}

export function armarZTurno(r: ResumenTurno, cab: CabeceraImpresion, o: OpcionesZ): Linea[] {
  const { ancho } = o
  const t = r.turno
  const fecha = (iso: string) => fechaTicket(iso, o.zonaHoraria)
  const out: Linea[] = [
    ...cabecera(
      cab,
      t.estado === 'cerrado' ? 'CIERRE DE TURNO (Z)' : 'TURNO ABIERTO (parcial)',
      ancho,
    ),
  ]
  if (t.cierreForzado) out.push(texto('*** CIERRE FORZADO ***', 'centro', { negrita: true }))
  out.push({ tipo: 'separador' })
  out.push(
    ...fila(
      `Turno #${t.numero}`,
      numeroTicket(cab.sede.codigo, cab.caja.numero, 0).replace(/-0+$/, ''),
      ancho,
    ),
  )
  out.push(...envolver(`Empleado: ${t.duenio}`, ancho).map((l) => texto(l)))
  out.push(...fila('Apertura', fecha(t.abiertoEn), ancho))
  if (t.cerradoEn) out.push(...fila('Cierre', fecha(t.cerradoEn), ancho))
  if (t.cierreForzado && t.cerradoPor) {
    const quien = `Cerró: ${t.cerradoPor}${t.autorizadoCierrePor ? ` (autorizó ${t.autorizadoCierrePor})` : ''}`
    out.push(...envolver(quien, ancho).map((l) => texto(l)))
  }

  // Sales
  out.push({ tipo: 'separador' }, texto('VENTAS', 'izq', { negrita: true }))
  out.push(...fila('Cantidad', String(r.ventas.cantidad), ancho))
  out.push(...fila('Total vendido', pesos(r.ventas.total), ancho, { negrita: true }))
  if (r.ventas.descuentos) out.push(...fila('Descuentos', pesos(r.ventas.descuentos), ancho))
  for (const [medio, monto] of Object.entries(r.cobrosPorMedio) as [MedioPago, number][]) {
    out.push(...fila(`  ${MEDIO_PAGO_LABEL[medio]}`, pesos(monto), ancho))
  }

  // Vales: what was left owed (not money) and what was paid of earlier vales (money).
  const cobrosVale = Object.entries(r.cobrosVale) as [MedioPago, number][]
  if (r.cobrosPorMedio.vale || cobrosVale.length) {
    out.push({ tipo: 'separador' }, texto('VALES', 'izq', { negrita: true }))
    out.push(...fila('Quedaron en vale', pesos(r.cobrosPorMedio.vale ?? 0), ancho))
    out.push(...fila('Pagos de vales', pesos(sumar(cobrosVale)), ancho))
    for (const [medio, monto] of cobrosVale) {
      out.push(...fila(`  ${MEDIO_PAGO_LABEL[medio]}`, pesos(monto), ancho))
    }
  }

  // Cash flow
  const ingresos = totalMovimientos(r.movimientos, 'ingreso')
  const retiros = totalMovimientos(r.movimientos, 'retiro')
  out.push({ tipo: 'separador' }, texto('EFECTIVO', 'izq', { negrita: true }))
  if (t.montoSugerido !== null)
    out.push(...fila('Dejó el turno anterior', pesos(t.montoSugerido), ancho))
  out.push(...fila('Inicial', pesos(t.montoInicial), ancho))
  if (t.diferenciaApertura) {
    out.push(...fila('Diferencia de apertura', signo(t.diferenciaApertura), ancho))
    if (t.motivoDiferenciaApertura) {
      out.push(...envolver(`  ${t.motivoDiferenciaApertura}`, ancho).map((l) => texto(l)))
    }
  }
  out.push(...fila('+ Cobros en efectivo', pesos(r.cobrosPorMedio.efectivo ?? 0), ancho))
  if (r.cobrosVale.efectivo) {
    out.push(...fila('+ Pagos de vales en efectivo', pesos(r.cobrosVale.efectivo), ancho))
  }
  if (ingresos) out.push(...fila(`+ ${MOVIMIENTO_LABEL.ingreso}`, pesos(ingresos), ancho))
  if (retiros) out.push(...fila(`- ${MOVIMIENTO_LABEL.retiro}`, pesos(retiros), ancho))
  out.push(...fila('= Debería haber', pesos(r.calculado.efectivo), ancho, { negrita: true }))

  // Count (closed shifts)
  if (r.arqueo.length) {
    out.push({ tipo: 'separador' }, texto('ARQUEO', 'izq', { negrita: true }))
    for (const a of r.arqueo) {
      out.push(texto(MEDIO_PAGO_LABEL[a.medio]))
      out.push(...fila('  Calculado', pesos(a.calculado), ancho))
      out.push(...fila('  Declarado', a.contado ? pesos(a.declarado) : 'no declarado', ancho))
      if (a.contado) out.push(...fila('  Diferencia', signo(a.declarado - a.calculado), ancho))
    }
    out.push(...fila('DIFERENCIA TOTAL', signo(t.diferencia ?? 0), ancho, { negrita: true }))
    out.push(...fila('Queda en caja', pesos(t.efectivoDejado ?? 0), ancho))
    const alCierre = totalMovimientos(r.movimientos, 'retiro_cierre')
    out.push(...fila(MOVIMIENTO_LABEL.retiro_cierre, pesos(alCierre), ancho))
  }

  // Control
  const c = r.contadores
  out.push({ tipo: 'separador' }, texto('CONTROL', 'izq', { negrita: true }))
  const cm = (label: string, x: { cantidad: number; monto: number }) =>
    fila(`${label} (${x.cantidad})`, pesos(x.monto), ancho)
  out.push(...cm('Ítems quitados', c.itemsQuitados))
  out.push(...cm('Ventas canceladas', c.ventasCanceladas))
  out.push(...cm('Descuentos', c.descuentos))
  out.push(...cm('Precios cambiados', c.preciosModificados))
  out.push(...fila('Cajón sin venta', String(c.cajonManual), ancho))
  out.push(...fila('Retiros con PIN', String(c.retirosAutorizados), ancho))

  out.push({ tipo: 'separador' })
  out.push(texto(`Impreso ${fechaTicket(o.impreso.toISOString(), o.zonaHoraria)}`))
  if (t.estado === 'cerrado') {
    out.push(
      { tipo: 'blanco' },
      { tipo: 'blanco' },
      texto('Firma: ' + '_'.repeat(Math.max(ancho - 7, 10))),
    )
  }
  return out
}

/** Daily Z: one line per shift plus the totals of the day for this caja. */
export function armarZDiario(
  rs: ResumenTurno[],
  cab: CabeceraImpresion,
  dia: string,
  o: OpcionesZ,
): Linea[] {
  const { ancho } = o
  const hora = (iso: string) => fechaTicket(iso, o.zonaHoraria).slice(11)
  const out: Linea[] = [
    ...cabecera(cab, `CIERRE DEL DÍA (Z diario) · ${dia}`, ancho),
    { tipo: 'separador' },
  ]
  if (!rs.length) {
    out.push(texto('Sin turnos en el día.', 'centro'))
    return out
  }
  const porMedio = new Map<MedioPago, number>()
  let pagosVales = 0
  let cantidad = 0
  let total = 0
  let diferencias = 0
  let abiertos = 0
  for (const r of rs) {
    const t = r.turno
    cantidad += r.ventas.cantidad
    total += r.ventas.total
    diferencias += t.diferencia ?? 0
    if (t.estado === 'abierto') abiertos++
    for (const [m, v] of Object.entries(r.cobrosPorMedio) as [MedioPago, number][]) {
      porMedio.set(m, (porMedio.get(m) ?? 0) + v)
    }
    pagosVales += sumar(Object.entries(r.cobrosVale) as [MedioPago, number][])
    const rango = `${hora(t.abiertoEn)}-${t.cerradoEn ? hora(t.cerradoEn) : 'abierto'}`
    out.push(
      ...envolver(
        `#${t.numero} ${t.duenio} ${rango}${t.cierreForzado ? ' (forzado)' : ''}`,
        ancho,
      ).map((l) => texto(l)),
    )
    out.push(...fila(`  ${r.ventas.cantidad} ventas`, pesos(r.ventas.total), ancho))
    if (t.estado === 'cerrado') out.push(...fila('  Diferencia', signo(t.diferencia ?? 0), ancho))
  }
  out.push({ tipo: 'separador' }, texto('TOTAL DEL DÍA', 'izq', { negrita: true }))
  out.push(...fila('Turnos', String(rs.length), ancho))
  out.push(...fila('Ventas', String(cantidad), ancho))
  out.push(...fila('Total vendido', pesos(total), ancho, { negrita: true }))
  for (const [m, v] of porMedio) out.push(...fila(`  ${MEDIO_PAGO_LABEL[m]}`, pesos(v), ancho))
  if (pagosVales) out.push(...fila('Pagos de vales', pesos(pagosVales), ancho))
  out.push(...fila('Diferencias de arqueo', signo(diferencias), ancho, { negrita: true }))
  if (abiertos)
    out.push(texto(`Atención: ${abiertos} turno(s) sin cerrar.`, 'izq', { negrita: true }))
  out.push({ tipo: 'separador' })
  out.push(texto(`Impreso ${fechaTicket(o.impreso.toISOString(), o.zonaHoraria)}`))
  return out
}

export interface MovimientoImpresion {
  tipo: 'retiro' | 'ingreso'
  monto: number
  motivo: string
  empleado: string
  autorizadoPor: string | null
  turnoNumero: number
  fecha: string
}

/** Voucher for a withdrawal / deposit, with a line to sign. */
export function armarComprobanteMovimiento(
  m: MovimientoImpresion,
  cab: CabeceraImpresion,
  o: OpcionesZ,
): Linea[] {
  const { ancho } = o
  const mitad = Math.floor(ancho / 2)
  return [
    ...cabecera(cab, m.tipo === 'retiro' ? 'RETIRO DE EFECTIVO' : 'INGRESO DE EFECTIVO', ancho),
    { tipo: 'separador' },
    ...columnas('MONTO', pesos(m.monto), mitad).map((l) =>
      texto(l, 'izq', { grande: true, negrita: true }),
    ),
    { tipo: 'blanco' },
    ...envolver(`Motivo: ${m.motivo}`, ancho).map((l) => texto(l)),
    ...fila(`Turno #${m.turnoNumero}`, fechaTicket(m.fecha, o.zonaHoraria), ancho),
    ...envolver(`Empleado: ${m.empleado}`, ancho).map((l) => texto(l)),
    ...(m.autorizadoPor
      ? envolver(`Autorizó: ${m.autorizadoPor}`, ancho).map((l) => texto(l))
      : []),
    { tipo: 'blanco' },
    { tipo: 'blanco' },
    texto('Firma: ' + '_'.repeat(Math.max(ancho - 7, 10))),
  ]
}
