import { test } from '@playwright/test'
import { DEV_CLAVE, DEV_DUENIO_EMAIL } from '../scripts/dev-constants'
import { expect, login } from './fixtures'

test.describe('login', () => {
  test('entra con email + contraseña + TOTP y llega al panel', async ({ browser }) => {
    // Fresh context (no saved session) to exercise the real login flow end to end.
    const ctx = await browser.newContext({ storageState: undefined })
    const page = await ctx.newPage()
    await login(page, DEV_DUENIO_EMAIL, DEV_CLAVE)
    await page.goto('/usuarios')
    await expect(page.getByRole('heading', { name: 'Usuarios' })).toBeVisible()
    await ctx.close()
  })

  test('rechaza una contraseña incorrecta y no deja entrar', async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: undefined })
    const page = await ctx.newPage()
    await page.goto('/login')
    await page.fill('#email', DEV_DUENIO_EMAIL)
    await page.fill('#password', 'clave-incorrecta-123')
    await page.getByRole('button', { name: /Ingresar/ }).click()
    // Stays on the credentials step: the TOTP input never appears.
    await expect(page.getByText(/Email o contraseña/i)).toBeVisible()
    await expect(page.locator('#codigo')).toHaveCount(0)
    expect(new URL(page.url()).pathname).toBe('/login')
    await ctx.close()
  })
})
