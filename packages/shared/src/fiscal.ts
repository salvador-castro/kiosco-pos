/**
 * Electronic invoicing (ARCA, ex AFIP) rules shared by the server (which requests the CAE)
 * and the caja (which prints the fiscal ticket). Money in centavos; rates in basis points.
 */
import type { CondicionIva } from './dominio'
import type { Centavos, PuntosBasicos } from './money'

/** ARCA voucher types used here (FEParamGetTiposCbte). */
export const TIPOS_COMPROBANTE = {
  facturaA: 1,
  notaCreditoA: 3,
  facturaB: 6,
  notaCreditoB: 8,
  facturaC: 11,
  notaCreditoC: 13,
} as const
export type TipoComprobante = (typeof TIPOS_COMPROBANTE)[keyof typeof TIPOS_COMPROBANTE]

export const LETRA_COMPROBANTE: Record<TipoComprobante, 'A' | 'B' | 'C'> = {
  1: 'A',
  3: 'A',
  6: 'B',
  8: 'B',
  11: 'C',
  13: 'C',
}

export const NOMBRE_COMPROBANTE: Record<TipoComprobante, string> = {
  1: 'Factura A',
  3: 'Nota de crédito A',
  6: 'Factura B',
  8: 'Nota de crédito B',
  11: 'Factura C',
  13: 'Nota de crédito C',
}

export const esNotaCredito = (t: TipoComprobante) => t === 3 || t === 8 || t === 13

/**
 * Voucher for a sale to an unidentified consumidor final: monotributo → C; responsable
 * inscripto → B (Factura A, to another RI with CUIT, isn't offered yet).
 */
export function tipoFactura(condicion: CondicionIva): TipoComprobante {
  return condicion === 'monotributo' ? TIPOS_COMPROBANTE.facturaC : TIPOS_COMPROBANTE.facturaB
}

/** The credit note that cancels an invoice of that type. */
export function tipoNotaCredito(factura: TipoComprobante): TipoComprobante {
  const nc: Partial<Record<TipoComprobante, TipoComprobante>> = { 1: 3, 6: 8, 11: 13 }
  const t = nc[factura]
  if (t === undefined) throw new Error(`El comprobante ${factura} no es una factura`)
  return t
}

/** ARCA ids of the VAT rates (FEParamGetTiposIva). */
export const ID_ALICUOTA_ARCA: Record<number, number> = {
  0: 3,
  250: 9,
  500: 8,
  1050: 4,
  2100: 5,
  2700: 6,
}

export interface LineaFiscal {
  /** Line total before the sale-level discount (cents, VAT included). */
  subtotal: Centavos
  alicuotaIvaBps: PuntosBasicos
}

export interface AlicuotaDesglose {
  alicuotaIvaBps: PuntosBasicos
  /** ARCA id (`AlicIva.Id`). */
  idArca: number
  /** Taxable base and VAT of this rate; base + iva = what was charged at this rate. */
  base: Centavos
  iva: Centavos
}

export interface DesgloseIva {
  total: Centavos
  neto: Centavos
  iva: Centavos
  alicuotas: AlicuotaDesglose[]
}

/**
 * VAT contained in a consumer sale: the sale-level discount is spread over the lines in
 * proportion to their amount (the remainder goes to the biggest line, so the parts add up
 * exactly), then each rate's base is total / (1 + rate), rounded to the cent.
 */
export function desgloseIva(lineas: LineaFiscal[], descuento: Centavos): DesgloseIva {
  const subtotal = lineas.reduce((a, l) => a + l.subtotal, 0)
  const total = subtotal - descuento
  if (total < 0) throw new RangeError('El descuento supera el subtotal')
  const porAlicuota = new Map<number, number>()
  for (const l of lineas) {
    if (ID_ALICUOTA_ARCA[l.alicuotaIvaBps] === undefined) {
      throw new RangeError(`Alícuota de IVA no admitida: ${l.alicuotaIvaBps / 100}%`)
    }
    porAlicuota.set(l.alicuotaIvaBps, (porAlicuota.get(l.alicuotaIvaBps) ?? 0) + l.subtotal)
  }
  // Discount per rate, proportional; remainder to the biggest group.
  const grupos = [...porAlicuota.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])
  const descuentos = grupos.map(([, monto]) =>
    subtotal > 0 ? Math.floor((descuento * monto) / subtotal) : 0,
  )
  const resto = descuento - descuentos.reduce((a, d) => a + d, 0)
  if (descuentos.length > 0) descuentos[0] = (descuentos[0] ?? 0) + resto

  const alicuotas = grupos
    .map(([bps, monto], i) => {
      const cobrado = monto - (descuentos[i] ?? 0)
      const base = Math.round((cobrado * 10_000) / (10_000 + bps))
      return { alicuotaIvaBps: bps, idArca: ID_ALICUOTA_ARCA[bps] ?? 0, base, iva: cobrado - base }
    })
    .filter((a) => a.base !== 0 || a.iva !== 0)
    .sort((a, b) => a.alicuotaIvaBps - b.alicuotaIvaBps)
  return {
    total,
    neto: alicuotas.reduce((a, x) => a + x.base, 0),
    iva: alicuotas.reduce((a, x) => a + x.iva, 0),
    alicuotas,
  }
}

/**
 * "Régimen de Transparencia Fiscal al Consumidor" (Ley 27.743): a Factura B to a consumer
 * shows the VAT it contains and the other national indirect taxes (RG 5614: none here).
 */
export function leyendaIvaContenido(iva: Centavos, formatear: (c: Centavos) => string): string[] {
  return [
    'Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)',
    `IVA contenido: ${formatear(iva)}`,
    `Otros impuestos nacionales indirectos: ${formatear(0)}`,
  ]
}

export interface DatosQrFiscal {
  /** yyyy-mm-dd */
  fecha: string
  cuit: string
  puntoVenta: number
  tipo: TipoComprobante
  numero: number
  total: Centavos
  cae: string
}

/**
 * URL of the fiscal QR (RG 4892): base64 of a JSON with the voucher data, numbers as
 * numbers. Consumidor final sin identificar: tipoDocRec 99, nroDocRec 0.
 */
export function urlQrFiscal(d: DatosQrFiscal): string {
  const json = JSON.stringify({
    ver: 1,
    fecha: d.fecha,
    cuit: Number(d.cuit),
    ptoVta: d.puntoVenta,
    tipoCmp: d.tipo,
    nroCmp: d.numero,
    importe: d.total / 100,
    moneda: 'PES',
    ctz: 1,
    tipoDocRec: 99,
    nroDocRec: 0,
    tipoCodAut: 'E',
    codAut: Number(d.cae),
  })
  const b64 =
    typeof btoa === 'function'
      ? btoa(String.fromCharCode(...new TextEncoder().encode(json)))
      : Buffer.from(json, 'utf8').toString('base64')
  return `https://www.afip.gob.ar/fe/qr/?p=${b64}`
}

/** "00006-00001234": point of sale and number, as printed. */
export const numeroComprobante = (puntoVenta: number, numero: number) =>
  `${String(puntoVenta).padStart(5, '0')}-${String(numero).padStart(8, '0')}`
