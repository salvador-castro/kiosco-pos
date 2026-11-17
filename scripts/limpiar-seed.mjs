#!/usr/bin/env node
// Removes the development seed (supabase/seed.sql) from a Supabase database.
//
//   pnpm db:seed:clean            → dry run: shows what would be deleted
//   pnpm db:seed:clean --confirm  → deletes inside a single transaction
//
// Requires SUPABASE_DB_URL (root .env.local). The demo comercio is only deleted
// when no other (non-seed) perfiles or terminales reference it.
import postgres from 'postgres'
import { limpiarSeed } from './limpiar-seed-core.mjs'

const confirm = process.argv.includes('--confirm')
const url = process.env.SUPABASE_DB_URL
if (!url) {
  console.error('Falta SUPABASE_DB_URL (connection string del Session pooler) en .env.local')
  process.exit(1)
}

const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} })

try {
  console.log(
    `Base: ${new URL(url).hostname}${confirm ? '' : '  (modo prueba, no se borra nada)'}\n`,
  )
  await sql.begin((tx) => limpiarSeed((text, params = []) => tx.unsafe(text, params), { confirm }))
} catch (err) {
  console.error('\n✖ Error, no se aplicó ningún cambio:', err instanceof Error ? err.message : err)
  process.exitCode = 1
} finally {
  await sql.end()
}
