/**
 * Non-fiscal ticket layout. One model (list of lines) → ESC/POS bytes AND a plain-text
 * preview, so what the screen shows is what the paper gets.
 */
import {
  formatARS,
  formatCantidad,
  formatCuit,
  MEDIO_PAGO_LABEL,
  type MedioPago,
  type UnidadVenta,
} from '@kiosco/shared'
import { largo, type PaginaCodigos } from './codificacion'
import { EscPos, type Alineacion } from './escpos'

export const ANCHOS_TICKET = [48, 32] as const

export interface VentaTicket {
  comercio: { nombre: string; domicilio: string | null; cuit: string | null }
  terminal: { nombre: string; numero: number }
  venta: { numero: number; fecha: string; subtotal: number; descuento: number; total: number }
  cajero: string
  items: {
    descripcion: string
    cantidad: number
    unidadVenta: UnidadVenta
    precioUnitario: number
    subtotal: number
  }[]
  pagos: { medio: MedioPago; monto: number; vuelto: number }[]
}

export interface OpcionesTicket {
  /** Characters per line in normal size (48 for 80 mm, 32 for 58 mm). */
  ancho: number
  pie?: string | null
  /** Marks the copy as a reprint (the original was already handed out). */
  reimpresion?: boolean
  /** Only for tests; the app prints in the machine's local time. */
  zonaHoraria?: string
}

export type Linea =
  | { tipo: 'texto'; texto: string; alineacion: Alineacion; negrita?: boolean; grande?: boolean }
  | { tipo: 'separador' }
  | { tipo: 'blanco' }

/** `T01-000123`: terminal number + sale number. */
export const numeroTicket = (terminal: number, venta: number) =>
  `T${String(terminal).padStart(2, '0')}-${String(venta).padStart(6, '0')}`

/** "17/11/2026 16:30" (24 h, local time unless a zone is given). */
export function fechaTicket(isoUtc: string, zonaHoraria?: string): string {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('es-AR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: zonaHoraria,
    })
      .formatToParts(new Date(isoUtc))
      .map((p) => [p.type, p.value]),
  )
  return `${partes.day}/${partes.month}/${partes.year} ${partes.hour}:${partes.minute}`
}

/** Money without the "$" symbol spacing quirks of Intl (NBSP), for columns. */
const pesos = (centavos: number) => formatARS(centavos).replace(/\s/g, ' ').replace('$ ', '$')

/** Word wrap; words longer than the width are cut. */
export function envolver(texto: string, ancho: number): string[] {
  const lineas: string[] = []
  let actual = ''
  for (const palabra of texto.trim().split(/\s+/)) {
    let p = palabra
    while (largo(p) > ancho) {
      if (actual) {
        lineas.push(actual)
        actual = ''
      }
      lineas.push([...p].slice(0, ancho).join(''))
      p = [...p].slice(ancho).join('')
    }
    if (!actual) actual = p
    else if (largo(actual) + 1 + largo(p) <= ancho) actual += ` ${p}`
    else {
      lineas.push(actual)
      actual = p
    }
  }
  if (actual) lineas.push(actual)
  return lineas
}

/** Left and right text on one line; if they don't fit, right goes on its own line. */
export function columnas(izq: string, der: string, ancho: number): string[] {
  const espacio = ancho - largo(izq) - largo(der)
  if (espacio >= 1) return [izq + ' '.repeat(espacio) + der]
  return [...envolver(izq, ancho), ' '.repeat(Math.max(ancho - largo(der), 0)) + der]
}

const texto = (t: string, alineacion: Alineacion = 'izq', extra = {}): Linea => ({
  tipo: 'texto',
  texto: t,
  alineacion,
  ...extra,
})

export function armarTicket(v: VentaTicket, o: OpcionesTicket): Linea[] {
  const { ancho } = o
  const mitad = Math.floor(ancho / 2)
  const fecha = fechaTicket(v.venta.fecha, o.zonaHoraria)
  const out: Linea[] = []

  // Header
  for (const l of envolver(v.comercio.nombre, mitad)) out.push(texto(l, 'centro', { grande: true }))
  if (v.comercio.domicilio) {
    for (const l of envolver(v.comercio.domicilio, ancho)) out.push(texto(l, 'centro'))
  }
  if (v.comercio.cuit) out.push(texto(`CUIT ${formatCuit(v.comercio.cuit)}`, 'centro'))
  out.push({ tipo: 'blanco' })
  out.push(texto('NO VÁLIDO COMO FACTURA', 'centro', { negrita: true }))
  if (o.reimpresion) out.push(texto('*** REIMPRESIÓN ***', 'centro', { negrita: true }))
  out.push({ tipo: 'separador' })
  for (const l of columnas(
    `Ticket ${numeroTicket(v.terminal.numero, v.venta.numero)}`,
    fecha,
    ancho,
  )) {
    out.push(texto(l))
  }
  for (const l of envolver(`${v.terminal.nombre} · Atendió: ${v.cajero}`, ancho)) out.push(texto(l))
  out.push({ tipo: 'separador' })

  // Items: description, then "qty x price ... subtotal"
  for (const i of v.items) {
    for (const l of envolver(i.descripcion, ancho)) out.push(texto(l))
    const detalle =
      i.unidadVenta === 'kg'
        ? `  ${formatCantidad(i.cantidad, 'kg')} x ${pesos(i.precioUnitario)}/kg`
        : `  ${formatCantidad(i.cantidad, 'unidad')} x ${pesos(i.precioUnitario)}`
    for (const l of columnas(detalle, pesos(i.subtotal), ancho)) out.push(texto(l))
  }
  out.push({ tipo: 'separador' })

  // Totals
  if (v.venta.descuento > 0) {
    for (const l of columnas('Subtotal', pesos(v.venta.subtotal), ancho)) out.push(texto(l))
    for (const l of columnas('Descuento', `-${pesos(v.venta.descuento)}`, ancho)) out.push(texto(l))
  }
  for (const l of columnas('TOTAL', pesos(v.venta.total), mitad)) {
    out.push(texto(l, 'izq', { grande: true, negrita: true }))
  }
  out.push({ tipo: 'blanco' })

  // Payments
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

/** Width a line may use: double-size text takes two columns per character. */
const anchoLinea = (l: Linea, ancho: number) =>
  l.tipo === 'texto' && l.grande ? Math.floor(ancho / 2) : ancho

function alinearTexto(t: string, a: Alineacion, ancho: number): string {
  const resto = Math.max(ancho - largo(t), 0)
  if (a === 'der') return ' '.repeat(resto) + t
  if (a === 'centro') return ' '.repeat(Math.floor(resto / 2)) + t
  return t
}

/** Screen preview (monospace). Double-size lines are spread out to look wide. */
export function aTexto(lineas: Linea[], ancho: number): string {
  return lineas
    .map((l) => {
      if (l.tipo === 'separador') return '-'.repeat(ancho)
      if (l.tipo === 'blanco') return ''
      const t = alinearTexto(l.texto, l.alineacion, anchoLinea(l, ancho))
      return l.grande ? [...t].join(' ') : t
    })
    .join('\n')
}

export interface OpcionesImpresion {
  ancho: number
  pagina: PaginaCodigos
  abrirCajon?: boolean
}

export function aEscPos(lineas: Linea[], o: OpcionesImpresion): Uint8Array {
  const p = new EscPos(o.pagina).inicializar()
  // Open the drawer first: the cashier gets the change while the ticket prints.
  if (o.abrirCajon) p.abrirCajon()
  for (const l of lineas) {
    if (l.tipo === 'separador') {
      p.alinear('izq').linea('-'.repeat(o.ancho))
      continue
    }
    if (l.tipo === 'blanco') {
      p.linea()
      continue
    }
    p.alinear(l.alineacion)
    if (l.negrita) p.negrita(true)
    if (l.grande) p.grande(true)
    p.linea(l.texto)
    if (l.grande) p.grande(false)
    if (l.negrita) p.negrita(false)
  }
  return p.alinear('izq').avanzar(4).cortar().build()
}

/** Bytes for "open the drawer" alone (manual opening, authorized). */
export const bytesAbrirCajon = (pagina: PaginaCodigos) =>
  new EscPos(pagina).inicializar().abrirCajon().build()

/** Test page for Settings: sample text with accents and the configured width. */
export function paginaDePrueba(ancho: number, impresora: string): Linea[] {
  return [
    ...envolver('PRUEBA DE IMPRESIÓN', Math.floor(ancho / 2)).map((l) =>
      texto(l, 'centro', { grande: true, negrita: true }),
    ),
    { tipo: 'separador' },
    ...envolver(`Impresora: ${impresora}`, ancho).map((l) => texto(l)),
    texto(`Ancho: ${ancho} caracteres`),
    texto('Acentos: áéíóú ÁÉÍÓÚ ñÑ ü ¿? ¡!'),
    texto('1234567890'.repeat(Math.ceil(ancho / 10)).slice(0, ancho)),
    { tipo: 'separador' },
    texto('Si los acentos salen mal, elegí', 'izq'),
    texto('"sin acentos" en Ajustes.', 'izq'),
  ]
}
