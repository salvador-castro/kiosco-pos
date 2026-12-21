import { defineConfig } from 'drizzle-kit'

// Generates the server's SQL migrations (applied with `pnpm db:migrate`).
// Never edit an applied migration: change the schema and run `pnpm db:generate`.
export default defineConfig({
  dialect: 'postgresql',
  schema: './lib/server/db/schema.ts',
  out: './db/migrations',
  strict: true,
  verbose: true,
})
