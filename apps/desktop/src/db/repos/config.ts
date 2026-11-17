import {
  CONFIG_BALANZA_DEFAULT,
  type Permiso,
  PASOS_REDONDEO,
  POLITICAS_STOCK_NEGATIVO,
  type ConfigBalanza,
  type ModoRedondeo,
  type PoliticaStockNegativo,
} from '@kiosco/shared'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { PAGINAS_CODIGOS, type PaginaCodigos } from '@/impresion/codificacion'
import type { Db } from '../proxy'
import { config } from '../schema'
import { enSerie, exigirPermiso, insertEvento, insertOutbox, iso, type Actor } from './comun'

export interface ConfigValores {
  stock_negativo: PoliticaStockNegativo
  /** Max discount a cajero can apply without authorization (basis points). */
  descuento_tope_bps: number
  /** Minutes of inactivity before the session locks. 0 = never. */
  autobloqueo_min: number
  /** Centavos (0 = no rounding). */
  redondeo_paso: number
  redondeo_modo: ModoRedondeo
  /** Windows printer name (RAW), or null if not configured. */
  impresora: string | null
  /** Characters per line on the ticket (48 = 80 mm, 32 = 58 mm). */
  ancho_ticket: 48 | 32
  /** Scale labels (EAN-13 20–29). Disabled by default. */
  balanza: ConfigBalanza
  /** Print every ticket, or ask at checkout. */
  impresion_modo: 'siempre' | 'preguntar'
  /** Printer code page: PC850, or plain ASCII for models without it. */
  pagina_codigos: PaginaCodigos
  /** Optional text at the bottom of the ticket. */
  ticket_pie: string | null
  /** Kick the cash drawer when a sale is paid (partly) in cash. */
  cajon_al_cobrar_efectivo: boolean
}

export type ClaveConfig = keyof ConfigValores

/** `comercio` settings sync in Fase 2; `caja` settings stay on this PC. */
export const CONFIG_DEFAULTS: {
  [K in ClaveConfig]: { ambito: 'comercio' | 'caja'; valor: ConfigValores[K] }
} = {
  stock_negativo: { ambito: 'comercio', valor: 'avisar' },
  descuento_tope_bps: { ambito: 'comercio', valor: 0 },
  autobloqueo_min: { ambito: 'comercio', valor: 10 },
  redondeo_paso: { ambito: 'comercio', valor: 0 },
  redondeo_modo: { ambito: 'comercio', valor: 'arriba' },
  impresora: { ambito: 'caja', valor: null },
  ancho_ticket: { ambito: 'caja', valor: 48 },
  balanza: { ambito: 'comercio', valor: CONFIG_BALANZA_DEFAULT },
  impresion_modo: { ambito: 'caja', valor: 'siempre' },
  pagina_codigos: { ambito: 'caja', valor: 'pc850' },
  ticket_pie: { ambito: 'comercio', valor: null },
  cajon_al_cobrar_efectivo: { ambito: 'caja', valor: false },
}

/** Default values only (what a key that isn't stored yet reads as). */
export const CONFIG_VALORES_DEFAULT = Object.fromEntries(
  Object.entries(CONFIG_DEFAULTS).map(([k, d]) => [k, d.valor]),
) as unknown as ConfigValores

/** All settings, falling back to the defaults for keys that aren't stored. */
export async function leerConfig(db: Db): Promise<ConfigValores> {
  const filas = await db.select().from(config)
  const valores: Record<string, unknown> = { ...CONFIG_VALORES_DEFAULT }
  for (const f of filas) if (f.clave in CONFIG_DEFAULTS) valores[f.clave] = f.valor
  return valores as unknown as ConfigValores
}

/**
 * `config.valor` is NOT NULL JSON: Drizzle sends a JS `null` as SQL NULL, so it has to be
 * written as the JSON literal `'null'`.
 */
export const valorConfigSql = (v: unknown) => (v === null ? sql`'null'` : v)

/** Validation of each key (the settings screen and any future import go through here). */
export const ajustesSchema = z
  .object({
    stock_negativo: z.enum(POLITICAS_STOCK_NEGATIVO),
    descuento_tope_bps: z.number().int().min(0).max(10_000, 'El tope no puede superar el 100%'),
    autobloqueo_min: z.number().int().min(0).max(240, 'Máximo 240 minutos'),
    redondeo_paso: z
      .number()
      .refine((v) => (PASOS_REDONDEO as readonly number[]).includes(v), 'Paso inválido'),
    redondeo_modo: z.enum(['arriba', 'cercano', 'abajo']),
    impresora: z
      .string()
      .trim()
      .max(200)
      .nullable()
      .transform((v) => v || null),
    ancho_ticket: z.union([z.literal(48), z.literal(32)]),
    balanza: z.object({
      habilitada: z.boolean(),
      prefijos: z
        .array(z.string().regex(/^2\d$/, 'Los prefijos de balanza van de 20 a 29'))
        .min(1, 'Elegí al menos un prefijo'),
      largoPlu: z.union([z.literal(4), z.literal(5)]),
      tipo: z.enum(['peso', 'precio']),
      decimalesPrecio: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    }),
    impresion_modo: z.enum(['siempre', 'preguntar']),
    pagina_codigos: z.enum(PAGINAS_CODIGOS),
    ticket_pie: z
      .string()
      .trim()
      .max(200)
      .nullable()
      .transform((v) => v || null),
    cajon_al_cobrar_efectivo: z.boolean(),
  })
  .partial()

export type AjustesInput = z.input<typeof ajustesSchema>

/** Who can change each key (PROJECT_SPEC §4). */
export const PERMISO_AJUSTE: Record<ClaveConfig, Permiso> = {
  stock_negativo: 'ajustes.caja',
  descuento_tope_bps: 'ajustes.caja',
  autobloqueo_min: 'ajustes.caja',
  redondeo_paso: 'ajustes.caja',
  redondeo_modo: 'ajustes.caja',
  ticket_pie: 'ajustes.caja',
  impresion_modo: 'ajustes.caja',
  impresora: 'ajustes.impresora',
  ancho_ticket: 'ajustes.impresora',
  pagina_codigos: 'ajustes.avanzados',
  cajon_al_cobrar_efectivo: 'ajustes.avanzados',
  balanza: 'ajustes.avanzados',
}

/**
 * Saves the changed settings, each key with its own permission (`PERMISO_AJUSTE`). Every
 * key that actually changes gets an `ajuste_modificado` event with the previous and new
 * value (JSON); `comercio` keys also go to the outbox. One batch for all of them.
 */
export function guardarAjustes(db: Db, actor: Actor, input: AjustesInput, now = new Date()) {
  return enSerie(db, async () => {
    const nuevos = ajustesSchema.parse(input) as Partial<ConfigValores>
    const actuales = await leerConfig(db)
    const cambios = (Object.keys(nuevos) as ClaveConfig[]).filter(
      (k) => JSON.stringify(nuevos[k]) !== JSON.stringify(actuales[k]),
    )
    if (cambios.length === 0) return []
    // Only the keys that actually change need their permission (the screen sends them all).
    for (const p of new Set(cambios.map((k) => PERMISO_AJUSTE[k]))) {
      await exigirPermiso(db, actor, p)
    }

    const ts = iso(now)
    const ops = cambios.flatMap((clave) => {
      const valor = nuevos[clave]
      const { ambito } = CONFIG_DEFAULTS[clave]
      const fila = { clave, ambito, valor, updatedAt: ts }
      return [
        db
          .insert(config)
          .values({ ...fila, valor: valorConfigSql(valor) })
          .onConflictDoUpdate({
            target: config.clave,
            set: { valor: valorConfigSql(valor), updatedAt: ts },
          }),
        ...(ambito === 'comercio' ? [insertOutbox(db, 'config', clave, config, fila, now)] : []),
        ...insertEvento(
          db,
          actor,
          'ajuste_modificado',
          {
            clave,
            valor_anterior: JSON.stringify(actuales[clave]),
            valor_nuevo: JSON.stringify(valor),
          },
          now,
        ),
      ]
    })
    const [primero, ...resto] = ops
    if (primero) await db.batch([primero, ...resto])
    return cambios
  })
}
