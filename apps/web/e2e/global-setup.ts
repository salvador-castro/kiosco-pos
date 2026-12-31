/**
 * Global e2e setup: load the local env, make sure we're pointed at a local database, and
 * reseed it from scratch so every run starts from the same known state. Refuses to run
 * against anything but localhost.
 */
import { execFileSync } from 'node:child_process'
import { cargarEnvLocal, exigirLocal } from './fixtures'

export default function globalSetup() {
  cargarEnvLocal()
  exigirLocal()
  if (!process.env.ENCRYPTION_KEY) {
    throw new Error('Falta ENCRYPTION_KEY (ponela en apps/web/.env.development.local).')
  }
  // Reseed the local DB. The seed has its own localhost guard, too.
  execFileSync('pnpm', ['tsx', 'scripts/seed-dev.ts'], {
    cwd: process.cwd(),
    stdio: 'inherit',
    env: process.env,
  })
}
