import { test as setup } from '@playwright/test'
import { ADMIN, login } from './fixtures'

export const ESTADO_ADMIN = 'e2e/.auth/admin.json'

/** Logs in once as the admin and saves the session, reused by the rest of the suite. */
setup('autenticar admin', async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password)
  await page.context().storageState({ path: ESTADO_ADMIN })
})
