/**
 * CSV export (panel web): `;` as separator and comma decimals, with a BOM, so Excel in
 * Spanish opens it as is. The product export has the import's columns: it can be edited
 * and imported again (new products only; existing ones are skipped by name or code).
 */
import { formatCantidad, type UnidadVenta } from './cantidad'
import { NOMBRE_COMPROBANTE, type TipoComprobante } from './fiscal'
import { formatPesosInput, formatPorcentajeInput } from './importes'

const celda = (v: string) =>
  /[;"\r\n]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v

/** Rows → CSV text (first row: headers). */
export function escribirCsv(filas: readonly (readonly string[])[]): string {
  return `\uFEFF${filas.map((f) => f.map(celda).join(';')).join('\r\n')}\r\n`
}

export interface ProductoExportado {
  nombre: string
  codigos: string[]
  categoria: string | null
  proveedor: string | null
  unidadVenta: UnidadVenta
  costo: number
  margenBps: number | null
  precioVenta: number
  alicuotaIvaBps: number
  stockMinimo: number
  activo: boolean
}

export const COLUMNAS_EXPORTACION_PRODUCTOS = [
  'nombre',
  'codigos',
  'categoria',
  'proveedor',
  'unidad',
  'costo',
  'margen',
  'precio',
  'iva',
  'stock minimo',
  'activo',
] as const

const cantidad = (v: number, u: UnidadVenta) => formatCantidad(v, u).replace(/\s*kg$/, '')

export function csvProductos(productos: readonly ProductoExportado[]): string {
  return escribirCsv([
    COLUMNAS_EXPORTACION_PRODUCTOS,
    ...productos.map((p) => [
      p.nombre,
      p.codigos.join(' '),
      p.categoria ?? '',
      p.proveedor ?? '',
      p.unidadVenta,
      formatPesosInput(p.costo),
      p.margenBps === null ? '' : formatPorcentajeInput(p.margenBps),
      formatPesosInput(p.precioVenta),
      formatPorcentajeInput(p.alicuotaIvaBps),
      cantidad(p.stockMinimo, p.unidadVenta),
      p.activo ? 'si' : 'no',
    ]),
  ])
}

/** One authorized voucher (factura or credit note with CAE), for the accountant's export. */
export interface FacturaExportada {
  fecha: string // yyyy-mm-dd (ARCA date, Argentina)
  tipo: TipoComprobante
  puntoVenta: number
  numero: number
  cae: string
  caeVencimiento: string | null // yyyy-mm-dd
  neto: number // centavos
  iva: number // centavos
  total: number // centavos
}

export const COLUMNAS_EXPORTACION_FACTURAS = [
  'fecha',
  'comprobante',
  'punto de venta',
  'numero',
  'CAE',
  'vto CAE',
  'neto',
  'IVA',
  'total',
] as const

/** Authorized vouchers → CSV for the accountant (one row per comprobante). */
export function csvFacturas(facturas: readonly FacturaExportada[]): string {
  return escribirCsv([
    COLUMNAS_EXPORTACION_FACTURAS,
    ...facturas.map((f) => [
      f.fecha,
      NOMBRE_COMPROBANTE[f.tipo],
      String(f.puntoVenta).padStart(5, '0'),
      String(f.numero).padStart(8, '0'),
      f.cae,
      f.caeVencimiento ?? '',
      formatPesosInput(f.neto),
      formatPesosInput(f.iva),
      formatPesosInput(f.total),
    ]),
  ])
}
