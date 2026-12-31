import { test } from '@playwright/test'
import { ADMIN, expect, login } from './fixtures'

test('login real (email + contraseña + TOTP) y entra al panel', async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password)
  await page.goto('/usuarios')
  await expect(page.getByRole('heading', { name: 'Usuarios' })).toBeVisible()
})
