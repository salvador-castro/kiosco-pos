/**
 * Product form <-> domain conversion. The form works with text (what the user types,
 * Argentine format); the repository receives integers (cents, thousandths, basis points).
 * Pure functions, unit-tested in producto-form.test.ts.
 */
import {
  formatCantidad,
  formatPesosInput,
  formatPorcentajeInput,
  margenDesdePrecio,
  parseCantidad,
  parsePesos,
  parsePorcentaje,
  precioDesdeMargen,
  type ModoRedondeo,
  type ProductoInput,
  type UnidadVenta,
} from '@kiosco/shared'
import type { ProductoDetalle } from '@/db/repos/productos'

/** Radix Select can't use '' as an item value. */
export const NINGUNO = '__ninguno__'

export interface ProductoForm {
  nombre: string
  categoriaId: string
  proveedorId: string
  unidadVenta: UnidadVenta
  costo: string
  margen: string
  precio: string
  alicuotaIvaBps: string
  stockMinimo: string
  controlaStock: boolean
  activo: boolean
  codigos: string[]
  stockInicial: string
}

export const FORM_VACIO: ProductoForm = {
  nombre: '',
  categoriaId: NINGUNO,
  proveedorId: NINGUNO,
  unidadVenta: 'unidad',
  costo: '',
  margen: '',
  precio: '',
  alicuotaIvaBps: '2100',
  stockMinimo: '',
  controlaStock: true,
  activo: true,
  codigos: [],
  stockInicial: '',
}

/** Quantity without the unit suffix, for editable inputs ("0,250" / "12"). */
const cantidadInput = (milesimas: number, unidad: UnidadVenta) =>
  milesimas === 0 ? '' : formatCantidad(milesimas, unidad).replace(/\s*kg$/, '')

export function aFormulario(p: ProductoDetalle): ProductoForm {
  return {
    nombre: p.nombre,
    categoriaId: p.categoriaId ?? NINGUNO,
    proveedorId: p.proveedorId ?? NINGUNO,
    unidadVenta: p.unidadVenta,
    costo: p.costo ? formatPesosInput(p.costo) : '',
    margen: p.margenBps === null ? '' : formatPorcentajeInput(p.margenBps),
    precio: formatPesosInput(p.precioVenta),
    alicuotaIvaBps: String(p.alicuotaIvaBps),
    stockMinimo: cantidadInput(p.stockMinimo, p.unidadVenta),
    controlaStock: p.controlaStock,
    activo: p.activo,
    codigos: p.codigos,
    stockInicial: '',
  }
}

/** Empty → 0; otherwise thousandths (whole units for `unidad`, up to 3 decimals for kg). */
function cantidadOCero(txt: string, unidad: UnidadVenta): number | null {
  const t = txt.trim()
  if (t === '' || /^0+([.,]0*)?$/.test(t)) return 0
  return parseCantidad(t, unidad)
}

export type ErroresForm = Partial<Record<keyof ProductoForm, string>>

/** Form text → repository input, or per-field errors. Schema rules run in the repository. */
export function desdeFormulario(
  f: ProductoForm,
): { ok: true; datos: ProductoInput } | { ok: false; errores: ErroresForm } {
  const errores: ErroresForm = {}
  const costo = f.costo.trim() === '' ? 0 : parsePesos(f.costo)
  if (costo === null) errores.costo = 'Importe inválido (ej.: 1.234,50)'
  const precio = parsePesos(f.precio)
  if (precio === null || precio === 0) errores.precio = 'Ingresá el precio de venta'
  const margen = f.margen.trim() === '' ? null : parsePorcentaje(f.margen)
  if (f.margen.trim() !== '' && margen === null) errores.margen = 'Porcentaje inválido'
  const stockMinimo = cantidadOCero(f.stockMinimo, f.unidadVenta)
  if (stockMinimo === null) {
    errores.stockMinimo =
      f.unidadVenta === 'kg' ? 'Cantidad inválida (ej.: 0,500)' : 'Número entero'
  }
  const stockInicial = cantidadOCero(f.stockInicial, f.unidadVenta)
  if (stockInicial === null) {
    errores.stockInicial = f.unidadVenta === 'kg' ? 'Cantidad inválida (ej.: 2,5)' : 'Número entero'
  }
  if (f.nombre.trim() === '') errores.nombre = 'Ingresá un nombre'
  if (Object.keys(errores).length > 0) return { ok: false, errores }

  return {
    ok: true,
    datos: {
      nombre: f.nombre,
      categoriaId: f.categoriaId === NINGUNO ? null : f.categoriaId,
      proveedorId: f.proveedorId === NINGUNO ? null : f.proveedorId,
      unidadVenta: f.unidadVenta,
      costo: costo ?? 0,
      // Without cost a margin means nothing: keep it only when it can be computed.
      margenBps: costo ? margenDesdePrecio(costo, precio ?? 0) : null,
      precioVenta: precio ?? 0,
      alicuotaIvaBps: Number(f.alicuotaIvaBps),
      stockMinimo: stockMinimo ?? 0,
      controlaStock: f.controlaStock,
      activo: f.activo,
      codigos: f.codigos,
      stockInicial: stockInicial || null,
    },
  }
}

export interface Redondeo {
  paso: number
  modo: ModoRedondeo
}

/** Cost or margin edited → new price (rounded per settings). Null if it can't be computed. */
export function precioRecalculado(costo: string, margen: string, r: Redondeo): string | null {
  const c = parsePesos(costo)
  const m = parsePorcentaje(margen)
  if (!c || m === null) return null
  return formatPesosInput(precioDesdeMargen(c, m, r))
}

/** Price edited → new margin over cost. Null if there's no cost. */
export function margenRecalculado(costo: string, precio: string): string | null {
  const c = parsePesos(costo)
  const p = parsePesos(precio)
  if (!c || p === null) return null
  const m = margenDesdePrecio(c, p)
  return m === null ? null : formatPorcentajeInput(m)
}
