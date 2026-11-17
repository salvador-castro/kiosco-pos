import {
  CONFIG_BALANZA_DEFAULT,
  type ConfigBalanza,
  type ModoRedondeo,
  type PoliticaStockNegativo,
} from '@kiosco/shared'
import { sql } from 'drizzle-orm'
import type { Db } from '../proxy'
import { config } from '../schema'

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
  /** Characters per line on the ticket. */
  ancho_ticket: number
  /** Scale labels (EAN-13 20–29). Disabled by default. */
  balanza: ConfigBalanza
}

export type ClaveConfig = keyof ConfigValores

/** `comercio` settings sync in Fase 2; `terminal` settings stay on this machine. */
export const CONFIG_DEFAULTS: {
  [K in ClaveConfig]: { ambito: 'comercio' | 'terminal'; valor: ConfigValores[K] }
} = {
  stock_negativo: { ambito: 'comercio', valor: 'avisar' },
  descuento_tope_bps: { ambito: 'comercio', valor: 0 },
  autobloqueo_min: { ambito: 'comercio', valor: 10 },
  redondeo_paso: { ambito: 'comercio', valor: 0 },
  redondeo_modo: { ambito: 'comercio', valor: 'arriba' },
  impresora: { ambito: 'terminal', valor: null },
  ancho_ticket: { ambito: 'terminal', valor: 48 },
  balanza: { ambito: 'comercio', valor: CONFIG_BALANZA_DEFAULT },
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
