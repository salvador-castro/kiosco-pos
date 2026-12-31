import { expect, test } from '@playwright/test'

/**
 * Guards the four-size type scale against a real regression we hit: the class-merge helper did
 * not know the custom font sizes, so `cn('text-note text-muted-foreground')` dropped the size
 * and table headers rendered at body size (17 px). These read the *computed* sizes in the
 * browser, which is the only proof that the class survived the merge and applies.
 */

async function fuente(el: import('@playwright/test').Locator) {
  return el.evaluate((n) => {
    const s = getComputedStyle(n)
    return { fontSize: s.fontSize, lineHeight: s.lineHeight }
  })
}

test('los encabezados de tabla miden 13/16 en todas las pantallas con tabla', async ({ page }) => {
  const rutas = [
    '/productos',
    '/stock',
    '/categorias',
    '/proveedores',
    '/compras',
    '/usuarios',
    '/facturacion',
    '/reportes',
  ]
  let revisados = 0
  for (const ruta of rutas) {
    await page.goto(ruta)
    await page.waitForLoadState('networkidle').catch(() => {})
    const th = page.locator('table thead th')
    const n = await th.count()
    for (let i = 0; i < n; i++) {
      expect(await fuente(th.nth(i)), `${ruta} th#${i}`).toEqual({
        fontSize: '13px',
        lineHeight: '16px',
      })
      revisados++
    }
  }
  // At least a few real headers were measured (not all pages were silently empty).
  expect(revisados).toBeGreaterThan(3)
})

test('título, nota y número principal usan sus tamaños de la escala', async ({ page }) => {
  await page.goto('/usuarios')
  const titulo = page.getByRole('heading', { level: 1, name: 'Usuarios' })
  await titulo.waitFor()
  expect(await fuente(titulo)).toEqual({ fontSize: '24px', lineHeight: '32px' })

  await page.goto('/')
  const numero = page.locator('.text-display').first()
  await numero.waitFor()
  expect((await fuente(numero)).fontSize).toBe('88px')

  const nota = page.locator('.text-note').first()
  await nota.waitFor()
  expect(await fuente(nota)).toEqual({ fontSize: '13px', lineHeight: '16px' })
})
