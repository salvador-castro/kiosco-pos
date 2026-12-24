/**
 * Catalog validation shared by the desktop app, the CSV import and (Fase 2) the web panel.
 * All amounts in cents, quantities in thousandths, percentages in basis points.
 */
import { z } from 'zod'
import { UNIDADES_VENTA } from './cantidad'
import { normalizarCuit, validarCuit } from './cuit'

/** IVA rates offered in the UI (basis points). 21% is the default. */
export const ALICUOTAS_IVA_BPS = [0, 1050, 2100, 2700] as const

/** 1–3 digits too: internal short codes typed by hand (e.g. café chico = 6). */
export const CODIGO_BARRAS_MIN = 1
export const CODIGO_BARRAS_MAX = 14

/** Returns an error message (Spanish) or null. Format only: see `gtinValido` for checksum. */
export function validarCodigoBarras(codigo: string): string | null {
  if (!/^\d+$/.test(codigo)) return 'El código solo puede tener números'
  if (codigo.length < CODIGO_BARRAS_MIN || codigo.length > CODIGO_BARRAS_MAX) {
    return `El código debe tener entre ${CODIGO_BARRAS_MIN} y ${CODIGO_BARRAS_MAX} números`
  }
  return null
}

/**
 * GS1 check digit for EAN-8, UPC-A (12), EAN-13 and GTIN-14. Other lengths (internal
 * codes) return null: "not applicable". Used as a warning, never to block: some local
 * suppliers print codes with wrong check digits.
 */
export function gtinValido(codigo: string): boolean | null {
  if (!/^\d+$/.test(codigo) || ![8, 12, 13, 14].includes(codigo.length)) return null
  const digitos = [...codigo].map(Number)
  const dv = digitos.pop() as number
  const suma = digitos.reverse().reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0)
  return (10 - (suma % 10)) % 10 === dv
}

const nombre = (max: number, msg: string) => z.string().trim().min(1, msg).max(max)
const opcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
const centavos = (msg: string) => z.number().int(msg).min(0, msg)
const idOpcional = z
  .string()
  .nullable()
  .transform((v) => v || null)

export const categoriaSchema = z.object({
  nombre: nombre(60, 'Ingresá un nombre'),
})
export type CategoriaInput = z.input<typeof categoriaSchema>

export const proveedorSchema = z.object({
  nombre: nombre(120, 'Ingresá un nombre'),
  cuit: z
    .string()
    .trim()
    .transform((v) => (v ? normalizarCuit(v) : null))
    .superRefine((v, ctx) => {
      const error = v ? validarCuit(v) : null
      if (error) ctx.addIssue({ code: 'custom', message: error })
    }),
  telefono: opcional(40),
  email: z
    .string()
    .trim()
    .max(120)
    .transform((v) => v || null)
    .pipe(z.email('Email inválido').nullable()),
  notas: opcional(500),
})
export type ProveedorInput = z.input<typeof proveedorSchema>

export const productoSchema = z
  .object({
    nombre: nombre(120, 'Ingresá un nombre'),
    categoriaId: idOpcional,
    proveedorId: idOpcional,
    unidadVenta: z.enum(UNIDADES_VENTA),
    costo: centavos('Costo inválido'),
    /** Null when there's no cost to compute it from. */
    margenBps: z.number().int().min(-10_000).nullable(),
    precioVenta: centavos('Precio inválido'),
    alicuotaIvaBps: z
      .number()
      .refine((v) => (ALICUOTAS_IVA_BPS as readonly number[]).includes(v), 'Alícuota inválida'),
    stockMinimo: z.number().int().min(0, 'Stock mínimo inválido'),
    controlaStock: z.boolean(),
    activo: z.boolean(),
    codigos: z
      .array(
        z
          .string()
          .trim()
          .superRefine((v, ctx) => {
            const error = validarCodigoBarras(v)
            if (error) ctx.addIssue({ code: 'custom', message: error })
          }),
      )
      .max(20)
      .refine((cs) => new Set(cs).size === cs.length, 'Hay códigos repetidos'),
    /** Only on creation: creates an `ajuste` movement with motivo "stock inicial". */
    stockInicial: z.number().int().min(0, 'Stock inicial inválido').nullable(),
  })
  .refine((p) => p.precioVenta > 0, { path: ['precioVenta'], message: 'Ingresá el precio' })

export type ProductoInput = z.input<typeof productoSchema>
export type ProductoDatos = z.output<typeof productoSchema>

export const MOTIVO_STOCK_INICIAL = 'stock inicial'
