import { test } from '@playwright/test'
import { and, eq } from 'drizzle-orm'
import { movimientosStock, productos, sedes } from '../lib/server/db/schema'
import { conDb, expect } from './fixtures'

/** Current stock (thousandths) = sum of the stock movements for a product in a sede. */
async function stockDe(producto: string, sede: string) {
  return conDb(async (db) => {
    const [p] = await db
      .select({ id: productos.id })
      .from(productos)
      .where(eq(productos.nombre, producto))
      .limit(1)
    const [s] = await db.select({ id: sedes.id }).from(sedes).where(eq(sedes.nombre, sede)).limit(1)
    const rows = await db
      .select({ c: movimientosStock.cantidad, tipo: movimientosStock.tipo })
      .from(movimientosStock)
      .where(and(eq(movimientosStock.productoId, p!.id), eq(movimientosStock.sedeId, s!.id)))
    return {
      total: rows.reduce((a, r) => a + r.c, 0),
      ajustes: rows.filter((r) => r.tipo === 'ajuste').length,
    }
  })
}

async function abrirAjuste(page: import('@playwright/test').Page, producto: string) {
  await page.goto('/stock')
  await page.getByRole('button', { name: /Filtros/ }).click()
  await page.getByLabel('Estado').selectOption('todos')
  await page.getByLabel('Buscar').fill(producto)
  const fila = page.getByRole('row', { name: new RegExp(producto) })
  await fila.locator('button[title="Ajustar stock"]').first().click()
  const panel = page.locator('section', { hasText: 'Ajustar stock' })
  const info = await panel.locator('p').first().innerText()
  const sede = info.split('·')[1]!.trim()
  return { panel, sede }
}

test.describe('stock (ajuste por UI)', () => {
  const producto = 'Gaseosa lata'

  test('ajuste hacia arriba y hacia abajo queda registrado', async ({ page }) => {
    // Hacia arriba: fijar en 30.
    const a = await abrirAjuste(page, producto)
    await a.panel.getByLabel('Stock real').fill('30')
    await a.panel.getByLabel('Motivo').fill('Conteo e2e (sube)')
    await a.panel.getByRole('button', { name: 'Guardar ajuste' }).click()
    await expect(page.getByText(new RegExp(`Stock de ${producto}`))).toBeVisible()
    expect((await stockDe(producto, a.sede)).total).toBe(30000)

    // Hacia abajo: fijar en 5.
    const b = await abrirAjuste(page, producto)
    await b.panel.getByLabel('Stock real').fill('5')
    await b.panel.getByLabel('Motivo').fill('Merma e2e (baja)')
    await b.panel.getByRole('button', { name: 'Guardar ajuste' }).click()
    await expect(page.getByText(new RegExp(`Stock de ${producto}`))).toBeVisible()
    const fin = await stockDe(producto, b.sede)
    expect(fin.total).toBe(5000)
    expect(fin.ajustes).toBeGreaterThanOrEqual(2)
  })

  test('ajuste inválido: sin motivo muestra error y no cambia el stock', async ({ page }) => {
    const a = await abrirAjuste(page, producto)
    const antes = (await stockDe(producto, a.sede)).total
    await a.panel.getByLabel('Stock real').fill('99')
    await a.panel.getByLabel('Motivo').fill('')
    await a.panel.getByRole('button', { name: 'Guardar ajuste' }).click()
    await expect(page.getByText(/Ingresá el motivo/i)).toBeVisible()
    expect((await stockDe(producto, a.sede)).total).toBe(antes)
  })
})
