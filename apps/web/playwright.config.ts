/**
 * End-to-end tests (local only). They drive the real UI against a local Next dev server and
 * a local Postgres, reseeded in global setup. Run with: pnpm --filter @kiosco/web test:e2e
 * Requires a running local Postgres and apps/web/.env.development.local (DATABASE_URL +
 * ENCRYPTION_KEY pointing at localhost).
 */
import { defineConfig } from '@playwright/test'
import { cargarEnvLocal } from './e2e/fixtures'

cargarEnvLocal()

const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:3000'

/** process.env with the undefined values dropped, for Playwright's webServer. */
const envDefinido: Record<string, string> = Object.fromEntries(
  Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
)

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'e2e',
      testIgnore: /auth\.setup\.ts/,
      dependencies: ['setup'],
      use: { storageState: 'e2e/.auth/admin.json' },
    },
  ],
  webServer: {
    command: 'pnpm dev',
    url: `${baseURL}/login`,
    reuseExistingServer: true,
    timeout: 120_000,
    env: envDefinido,
  },
})
