/**
 * Product import from a CSV (panel web). Parsing and per-row validation live here so the
 * browser preview and the server check exactly the same thing.
 */
import { UNIDADES_VENTA, type UnidadVenta } from './cantidad'
import { ALICUOTAS_IVA_BPS, validarCodigoBarras } from './catalogo'
import { parsePesos, parsePorcentaje } from './importes'
import { margenDesdePrecio, precioDesdeMargen } from './money'

export const MAX_FILAS_IMPORTACION = 5000

/** Splits CSV text into rows of cells. Separator `;` or `,` (whichever the header uses). */
export function parsearCsv(texto: string): string[][] {
  const t = texto.replace(/^\uFEFF/, '')
  const primera = t.split(/\r?\n/, 1)[0] ?? ''
  const sep = (primera.match(/;/g)?.length ?? 0) >= (primera.match(/,/g)?.length ?? 0) ? ';' : ','
  const filas: string[][] = []
  let fila: string[] = []
  let celda = ''
  let comillas = false
  for (let i = 0; i < t.length; i++) {
    const c = t.charAt(i)
    if (comillas) {
      if (c === '"' && t[i + 1] === '"') {
        celda += '"'
        i++
      } else if (c === '"') comillas = false
      else celda += c
    } else if (c === '"' && celda === '') comillas = true
    else if (c === sep) {
      fila.push(celda)
      celda = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++
      fila.push(celda)
      if (fila.some((x) => x.trim() !== '')) filas.push(fila)
      fila = []
      celda = ''
    } else celda += c
  }
  fila.push(celda)
  if (fila.some((x) => x.trim() !== '')) filas.push(fila)
  return filas
}

/** Accepted headers (lowercase, no accents) → field. */
const COLUMNAS: Record<string, keyof FilaCruda> = {
  nombre: 'nombre',
  producto: 'nombre',
  descripcion: 'nombre',
  codigo: 'codigos',
  codigos: 'codigos',
  categoria: 'categoria',
  rubro: 'categoria',
  proveedor: 'proveedor',
  costo: 'costo',
  margen: 'margen',
  precio: 'precio',
  'precio venta': 'precio',
  iva: 'iva',
  unidad: 'unidad',
  'stock inicial': 'stockInicial',
  stock: 'stockInicial',
  'stock minimo': 'stockMinimo',
}

const normalizar = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[_\s]+/g, ' ')

interface FilaCruda {
  nombre: string
  codigos: string
  categoria: string
  proveedor: string
  costo: string
  margen: string
  precio: string
  iva: string
  unidad: string
  stockInicial: string
  stockMinimo: string
}

export interface FilaImportada {
  /** 1-based line in the file (the header is line 1). */
  linea: number
  nombre: string
  codigos: string[]
  categoria: string | null
  proveedor: string | null
  unidadVenta: UnidadVenta
  costo: number
  margenBps: number | null
  precioVenta: number
  alicuotaIvaBps: number
  /** Thousandths. */
  stockInicial: number | null
  stockMinimo: number
}

export interface ErrorFila {
  linea: number
  nombre: string
  errores: string[]
}

export interface ResultadoLectura {
  filas: FilaImportada[]
  errores: ErrorFila[]
  /** Error of the whole file (no header, unknown columns, too many rows). */
  errorArchivo: string | null
  /** Non-numeric codes dropped so the product imports anyway (e.g. "C1"); reported, not blocking. */
  codigosDescartados: string[]
}

/** "12" / "1,5" → thousandths; units only accept whole numbers. Null if invalid. */
function cantidadImportada(t: string, unidad: UnidadVenta): number | null {
  const s = t.trim().replace(',', '.')
  const re = unidad === 'kg' ? /^\d{1,6}(\.\d{1,3})?$/ : /^\d{1,6}$/
  if (!re.test(s)) return null
  const [ent = '0', dec = ''] = s.split('.')
  return Number(ent) * 1000 + Number(dec.padEnd(3, '0'))
}

/**
 * Reads and validates a product CSV. Codes go in one cell, separated by spaces, `|` or `/`.
 * Each row is checked on its own; a code repeated in two rows is an error on the second.
 */
export function leerCsvProductos(texto: string): ResultadoLectura {
  const filas = parsearCsv(texto)
  const encabezado = filas[0]
  const archivo = (errorArchivo: string): ResultadoLectura => ({
    filas: [],
    errores: [],
    errorArchivo,
    codigosDescartados: [],
  })
  if (!encabezado) return archivo('El archivo está vacío')
  const campos = encabezado.map((h) => COLUMNAS[normalizar(h)] ?? null)
  if (!campos.includes('nombre')) return archivo('Falta la columna "nombre"')
  if (!campos.includes('precio') && !campos.includes('costo')) {
    return archivo('Falta la columna "precio" (o "costo" y "margen")')
  }
  if (filas.length - 1 > MAX_FILAS_IMPORTACION) {
    return archivo(`Máximo ${MAX_FILAS_IMPORTACION} productos por archivo`)
  }

  const ok: FilaImportada[] = []
  const errores: ErrorFila[] = []
  const codigosDescartados: string[] = []
  const codigosVistos = new Map<string, number>()
  filas.slice(1).forEach((celdas, i) => {
    const linea = i + 2
    const c = {} as FilaCruda
    for (const k of Object.values(COLUMNAS)) c[k] = ''
    campos.forEach((k, j) => {
      if (k) c[k] = (celdas[j] ?? '').trim()
    })
    const errs: string[] = []
    const nombre = c.nombre.replace(/\s+/g, ' ')
    if (!nombre) errs.push('Falta el nombre')
    else if (nombre.length > 120) errs.push('El nombre tiene más de 120 caracteres')

    const unidadTxt = normalizar(c.unidad)
    const unidadVenta: UnidadVenta | null =
      unidadTxt === '' || unidadTxt === 'u' || unidadTxt === 'unidad'
        ? 'unidad'
        : (UNIDADES_VENTA as readonly string[]).includes(unidadTxt)
          ? (unidadTxt as UnidadVenta)
          : null
    if (!unidadVenta) errs.push('Unidad inválida (unidad o kg)')

    const todosCodigos = [...new Set(c.codigos.split(/[\s|/]+/).filter(Boolean))]
    const codigos: string[] = []
    for (const cod of todosCodigos) {
      // A non-numeric code (e.g. "C1") can't be stored: drop it and keep the product.
      if (validarCodigoBarras(cod)) {
        codigosDescartados.push(cod)
        continue
      }
      const otra = codigosVistos.get(cod)
      if (otra) errs.push(`El código ${cod} ya está en la línea ${otra}`)
      else codigos.push(cod)
    }

    const costo = c.costo ? parsePesos(c.costo) : 0
    if (costo === null) errs.push('Costo inválido')
    const margen = c.margen ? parsePorcentaje(c.margen) : null
    if (c.margen && margen === null) errs.push('Margen inválido')
    let precio = c.precio ? parsePesos(c.precio) : null
    if (c.precio && precio === null) errs.push('Precio inválido')
    if (precio === null && costo && margen !== null) precio = precioDesdeMargen(costo, margen)
    // A price of 0 is allowed (e.g. ingredients from the old system): only a missing/invalid
    // price blocks the row.
    if (precio === null) {
      if (!errs.some((e) => e.startsWith('Precio'))) errs.push('Falta el precio')
    }

    const ivaTxt = c.iva.replace(/%\s*$/, '')
    const iva = ivaTxt ? parsePorcentaje(ivaTxt) : 2100
    if (iva === null || !(ALICUOTAS_IVA_BPS as readonly number[]).includes(iva)) {
      errs.push('IVA inválido (0, 10,5, 21 o 27)')
    }

    const stockInicial =
      c.stockInicial && unidadVenta ? cantidadImportada(c.stockInicial, unidadVenta) : null
    if (c.stockInicial && stockInicial === null) errs.push('Stock inicial inválido')
    const stockMinimo =
      c.stockMinimo && unidadVenta ? cantidadImportada(c.stockMinimo, unidadVenta) : 0
    if (stockMinimo === null) errs.push('Stock mínimo inválido')

    if (
      errs.length ||
      !unidadVenta ||
      costo === null ||
      precio === null ||
      iva === null ||
      stockMinimo === null
    ) {
      errores.push({ linea, nombre, errores: errs })
      return
    }
    for (const cod of codigos) codigosVistos.set(cod, linea)
    ok.push({
      linea,
      nombre,
      codigos,
      categoria: c.categoria || null,
      proveedor: c.proveedor || null,
      unidadVenta,
      costo,
      margenBps: margen ?? (costo ? margenDesdePrecio(costo, precio) : null),
      precioVenta: precio,
      alicuotaIvaBps: iva,
      stockInicial: stockInicial && stockInicial > 0 ? stockInicial : null,
      stockMinimo,
    })
  })
  return {
    filas: ok,
    errores,
    errorArchivo: null,
    codigosDescartados: [...new Set(codigosDescartados)],
  }
}
