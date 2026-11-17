/**
 * Sedes and cajas: comercio → sedes → cajas. Name and number of a caja are unique within
 * its sede; the sede code identifies tickets across sedes (CAM-C03-000123).
 */
import { z } from 'zod'

export const sedeSchema = z.object({
  nombre: z.string().trim().min(1, 'Ingresá el nombre de la sede').max(60),
  codigo: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,4}$/, 'El código lleva de 2 a 4 letras o números (ej.: CAM)'),
  domicilio: z
    .string()
    .trim()
    .max(200)
    .transform((v) => v || null),
})
export type SedeInput = z.input<typeof sedeSchema>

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
