import { test } from '@playwright/test'
import { and, eq } from 'drizzle-orm'
import { compras, envioItems, envios, productos, sedes } from '../lib/server/db/schema'
import { conDb, expect } from './fixtures'

const PRODUCTO = 'Gaseosa lata'

/**
 * Units heading to a sede for a product via pending envíos. El stock entra a la sede recién
 * cuando una caja recibe el envío (sincronización); en el panel la compra genera el envío.
 */
async function enviadoA(producto: string, sede: string) {
  return conDb(async (db) => {
    const [p] = await db
      .select({ id: productos.id, costo: productos.costo })
      .from(productos)
      .where(eq(productos.nombre, producto))
      .limit(1)
    const [s] = await db.select({ id: sedes.id }).from(sedes).where(eq(sedes.nombre, sede)).limit(1)
    const rows = await db
      .select({ c: envioItems.cantidad })
      .from(envioItems)
      .innerJoin(envios, eq(envios.id, envioItems.envioId))
      .where(and(eq(envioItems.productoId, p!.id), eq(envios.sedeId, s!.id)))
    return { cantidad: rows.reduce((a, r) => a + r.c, 0), costo: p!.costo }
  })
}

const contarCompras = () =>
  conDb(async (db) => (await db.select({ id: compras.id }).from(compras)).length)

test.describe('compras (registro por UI)', () => {
  test('registrar una compra con reparto genera el envío a la sede', async ({ page }) => {
    await page.goto('/compras')
    const nueva = page.locator('section', {
      has: page.getByRole('heading', { name: 'Nueva compra' }),
    })

    await nueva.getByPlaceholder('Agregar producto').fill(PRODUCTO)
    await nueva.getByRole('button', { name: new RegExp(`^${PRODUCTO}`) }).click()

    // Primera sede del reparto (encabezado "→ <sede>", visible al agregar el producto).
    const sedeDestino = (await nueva.getByRole('columnheader', { name: /→/ }).first().innerText())
      .replace('→', '')
      .trim()
    const antes = await enviadoA(PRODUCTO, sedeDestino)

    const fila = nueva.getByRole('row').filter({ hasText: PRODUCTO })
    const inputs = fila.getByRole('textbox')
    await inputs.nth(0).fill('10') // cantidad
    await inputs.nth(1).fill('500') // costo unitario
    await inputs.nth(2).fill('10') // reparto a la primera sede

    await nueva.getByRole('button', { name: 'Registrar compra' }).click()
    await expect(page.getByText(/Compra registrada\. Envíos generados/)).toBeVisible()

    expect(await contarCompras()).toBeGreaterThan(0)
    const fin = await enviadoA(PRODUCTO, sedeDestino)
    expect(fin.cantidad).toBe(antes.cantidad + 10000) // +10 unidades en camino a la sede
    expect(fin.costo).toBe(50000) // la compra dejó el costo en $500
  })

  test('compra inválida: sin costo muestra error y no registra nada', async ({ page }) => {
    const antes = await contarCompras()
    await page.goto('/compras')
    const nueva = page.locator('section', {
      has: page.getByRole('heading', { name: 'Nueva compra' }),
    })
    await nueva.getByPlaceholder('Agregar producto').fill(PRODUCTO)
    await nueva.getByRole('button', { name: new RegExp(`^${PRODUCTO}`) }).click()

    const fila = nueva.getByRole('row').filter({ hasText: PRODUCTO })
    const inputs = fila.getByRole('textbox')
    await inputs.nth(0).fill('5') // cantidad
    await inputs.nth(1).fill('') // costo vacío → inválido
    await nueva.getByRole('button', { name: 'Registrar compra' }).click()

    await expect(page.getByText(/Revisá cantidad, costo y reparto/)).toBeVisible()
    expect(await contarCompras()).toBe(antes)
  })
})
