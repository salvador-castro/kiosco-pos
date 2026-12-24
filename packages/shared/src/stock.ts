/**
 * Stock operations: adjustments and losses (caja), purchases with their distribution to
 * sedes and manual shipments (panel). Quantities in thousandths, money in cents.
 */
import { z } from 'zod'

const motivo = z.string().trim().min(1, 'Ingresá el motivo').max(200)
const milesimas = z.number().int().positive('La cantidad tiene que ser mayor a cero')

/**
 * Caja → Stock. `ajuste` takes a signed quantity (a count that found more or less);
 * `merma` (broken, expired, eaten) is always an exit: give it positive.
 */
export const ajusteStockSchema = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('ajuste'),
    productoId: z.string().min(1),
    cantidad: z
      .number()
      .int()
      .refine((v) => v !== 0, 'La cantidad no puede ser cero'),
    motivo,
  }),
  z.object({
    tipo: z.literal('merma'),
    productoId: z.string().min(1),
    cantidad: milesimas,
    motivo,
  }),
])
export type AjusteStock = z.infer<typeof ajusteStockSchema>

const itemReparto = z.object({ sedeId: z.uuid(), cantidad: z.number().int().min(0) })

export const compraSchema = z
  .object({
    /** An existing supplier, or `proveedorNuevo` to create one. */
    proveedorId: z.uuid().nullable(),
    proveedorNuevo: z.string().trim().max(120).nullable(),
    numeroComprobante: z.string().trim().max(40).nullable(),
    fecha: z.iso.date('Fecha inválida'),
    notas: z.string().trim().max(500).nullable(),
    items: z
      .array(
        z.object({
          productoId: z.uuid(),
          cantidad: milesimas,
          costoUnitario: z.number().int().min(0, 'Costo inválido'),
          /** How many go to each sede. What isn't assigned stays explicit as "sin asignar". */
          reparto: z.array(itemReparto).max(50),
        }),
      )
      .min(1, 'Agregá al menos un producto')
      .max(500),
  })
  .superRefine((c, ctx) => {
    c.items.forEach((it, i) => {
      const repartido = it.reparto.reduce((a, r) => a + r.cantidad, 0)
      if (repartido > it.cantidad) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', i, 'reparto'],
          message: 'Se reparte más de lo que se compró',
        })
      }
      if (new Set(it.reparto.map((r) => r.sedeId)).size !== it.reparto.length) {
        ctx.addIssue({ code: 'custom', path: ['items', i, 'reparto'], message: 'Sede repetida' })
      }
    })
    if (new Set(c.items.map((i) => i.productoId)).size !== c.items.length) {
      ctx.addIssue({ code: 'custom', path: ['items'], message: 'Hay productos repetidos' })
    }
  })
export type CompraInput = z.input<typeof compraSchema>
export type CompraDatos = z.output<typeof compraSchema>

/** Envío without a purchase (e.g. stock the dueño already had). */
export const envioManualSchema = z.object({
  sedeId: z.uuid(),
  notas: z.string().trim().max(500).nullable(),
  items: z
    .array(z.object({ productoId: z.uuid(), cantidad: milesimas }))
    .min(1, 'Agregá al menos un producto')
    .max(500)
    .refine(
      (items) => new Set(items.map((i) => i.productoId)).size === items.length,
      'Hay productos repetidos',
    ),
})
export type EnvioManual = z.output<typeof envioManualSchema>

/** Units not assigned to any sede in a purchase item. */
export const sinAsignar = (item: { cantidad: number; reparto: { cantidad: number }[] }) =>
  item.cantidad - item.reparto.reduce((a, r) => a + r.cantidad, 0)
