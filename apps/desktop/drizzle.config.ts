import { defineConfig } from 'drizzle-kit'

// Generates SQL migrations applied by the Rust layer at startup (src-tauri/src/db).
// Never edit an already released migration: add a new one with `pnpm db:generate`.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './src-tauri/migrations',
  strict: true,
  verbose: true,
})
