import { existsSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '../../lib/server/db/schema'

/**
 * Scripts run outside Next (no `server-only`): they read DATABASE_URL from the env or from
 * apps/web/.env.local, the same file Next uses in dev and on the VPS.
 */
export function conectar() {
  if (!process.env.DATABASE_URL && existsSync('.env.local')) process.loadEnvFile('.env.local')
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error('Falta DATABASE_URL (en apps/web/.env.local o en el entorno)')
    process.exit(1)
  }
  const cliente = postgres(url, { max: 1, onnotice: () => {} })
  return { db: drizzle(cliente, { schema }), cliente, destino: describir(url) }
}

/** "usuario@host:puerto/base", never the password. */
export function describir(url: string): string {
  const u = new URL(url)
  return `${decodeURIComponent(u.username)}@${u.hostname}:${u.port || '5432'}${u.pathname}`
}
