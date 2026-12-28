/**
 * Sedes and cajas: comercio → sedes → cajas. Name and number of a caja are unique within
 * its sede; the sede code identifies tickets across sedes (CAM-C03-000123).
 */
import { z } from 'zod'
import { normalizarCuit, validarCuit } from './cuit'
import { CONDICIONES_IVA, type CondicionIva } from './dominio'

export const CONDICION_IVA_LABEL: Record<CondicionIva, string> = {
  monotributo: 'Monotributo',
  responsable_inscripto: 'Responsable inscripto',
  exento: 'IVA Exento',
}

const vacioANull = (v: string) => v || null

/**
 * Fiscal data of the sede (each sede may be a different taxpayer). All optional: a sede
 * without its own CUIT uses the comercio's (see `emisorDeSede`). Razón social, CUIT and
 * condición IVA go together.
 */
const datosFiscales = {
  razonSocial: z.string().trim().max(120).default('').transform(vacioANull),
  cuit: z
    .string()
    .default('')
    .transform((v) => normalizarCuit(v))
    .superRefine((v, ctx) => {
      const error = v ? validarCuit(v) : null
      if (error) ctx.addIssue({ code: 'custom', message: error })
    })
    .transform(vacioANull),
  condicionIva: z
    .enum([...CONDICIONES_IVA, ''])
    .default('')
    .transform((v) => (v || null) as CondicionIva | null),
  ingresosBrutos: z.string().trim().max(20).default('').transform(vacioANull),
  inicioActividades: z
    .string()
    .trim()
    .default('')
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Usá el formato AAAA-MM-DD')
    .transform(vacioANull),
  puntoVenta: z
    .union([z.number(), z.string().trim()])
    .default('')
    .transform((v, ctx) => {
      if (v === '') return null
      const n = Number(v)
      if (!Number.isInteger(n) || n < 1 || n > 99_998) {
        ctx.addIssue({ code: 'custom', message: 'El punto de venta va de 1 a 99998' })
        return z.NEVER
      }
      return n
    }),
}

/** Name, code and address — the sede fields edited from the panel (fiscal data is separate). */
export const sedeBasicaSchema = z.object({
  nombre: z.string().trim().min(1, 'Ingresá el nombre de la sede').max(60),
  codigo: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,4}$/, 'El código lleva de 2 a 4 letras o números (ej.: CAM)'),
  domicilio: z.string().trim().max(200).transform(vacioANull),
})
export type SedeBasicaInput = z.input<typeof sedeBasicaSchema>

/** Razón social, CUIT and condición IVA go together: if any is set, all three must be. */
function refinarFiscales(
  s: {
    razonSocial: string | null
    cuit: string | null
    condicionIva: CondicionIva | null
    inicioActividades: string | null
    puntoVenta: number | null
  },
  ctx: z.RefinementCtx,
) {
  const algo = s.razonSocial || s.cuit || s.condicionIva || s.inicioActividades || s.puntoVenta
  if (!algo) return
  const faltan: [keyof typeof s, string][] = [
    ['razonSocial', 'Ingresá la razón social'],
    ['cuit', 'Ingresá el CUIT'],
    ['condicionIva', 'Elegí la condición frente al IVA'],
  ]
  for (const [campo, message] of faltan) {
    if (!s[campo]) ctx.addIssue({ code: 'custom', path: [campo], message })
  }
}

/** Only the fiscal data of a sede — edited from the panel (Facturación → Datos fiscales). */
export const datosFiscalesSchema = z.object(datosFiscales).superRefine(refinarFiscales)
export type DatosFiscalesInput = z.input<typeof datosFiscalesSchema>

export const sedeSchema = z
  .object({
    ...sedeBasicaSchema.shape,
    ...datosFiscales,
  })
  .superRefine(refinarFiscales)
export type SedeInput = z.input<typeof sedeSchema>
export type SedeDatos = z.output<typeof sedeSchema>

export interface DatosFiscales {
  razonSocial: string | null
  cuit: string | null
  condicionIva: CondicionIva | null
  ingresosBrutos: string | null
  domicilio: string | null
  inicioActividades: string | null
}

/**
 * Who issues the tickets of a sede: the sede itself when it has its own CUIT, otherwise
 * the comercio (single-taxpayer clients). Never mixes fields of both.
 */
export function emisorDeSede(sede: DatosFiscales, comercio: DatosFiscales): DatosFiscales {
  return sede.cuit ? sede : comercio
}

export const cajaSchema = z.object({
  nombre: z.string().trim().min(1, 'Ingresá un nombre para la caja').max(40),
  numero: z.coerce
    .number<number>('Ingresá un número')
    .int('Ingresá un número entero')
    .min(1, 'Entre 1 y 99')
    .max(99, 'Entre 1 y 99'),
})
export type CajaInput = z.input<typeof cajaSchema>

/** `CAM-C03-000123`: sede code, caja number, sale number (per caja). */
export function numeroTicket(codigoSede: string, numeroCaja: number, numeroVenta: number): string {
  return `${codigoSede}-C${String(numeroCaja).padStart(2, '0')}-${String(numeroVenta).padStart(6, '0')}`
}
