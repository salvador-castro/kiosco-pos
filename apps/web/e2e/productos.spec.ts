import { test } from '@playwright/test'
import { eq } from 'drizzle-orm'
import { productos } from '../lib/server/db/schema'
import { conDb, expect } from './fixtures'

const sufijo = Date.now()

async function buscarProducto(nombre: string) {
  return conDb(async (db) => {
    const [p] = await db
      .select({ nombre: productos.nombre, precio: productos.precioVenta, activo: productos.activo })
      .from(productos)
      .where(eq(productos.nombre, nombre))
      .limit(1)
    return p ?? null
  })
}

const contarProductos = () =>
  conDb(async (db) => (await db.select({ id: productos.id }).from(productos)).length)

test.describe('productos (escritura por UI)', () => {
  test('alta: crea un producto y queda en la base', async ({ page }) => {
    const nombre = `E2E Alta ${sufijo}`
    await page.goto('/productos')
    await page.getByRole('button', { name: 'Nuevo producto' }).click()
    const dialogo = page.getByRole('dialog')
    await dialogo.getByLabel('Nombre').fill(nombre)
    await dialogo.getByLabel('Precio de venta').fill('1500')
    await dialogo.getByRole('button', { name: 'Crear producto' }).click()

    await expect(page.getByText(`“${nombre}” creado.`)).toBeVisible()
    const p = await buscarProducto(nombre)
    expect(p).not.toBeNull()
    expect(p!.precio).toBe(150000) // $1500 en centavos
  })

  test('alta inválida: sin nombre muestra error y no guarda nada', async ({ page }) => {
    const antes = await contarProductos()
    await page.goto('/productos')
    await page.getByRole('button', { name: 'Nuevo producto' }).click()
    const dialogo = page.getByRole('dialog')
    await dialogo.getByLabel('Precio de venta').fill('999')
    await dialogo.getByRole('button', { name: 'Crear producto' }).click()

    await expect(page.getByText(/Falta el nombre/i)).toBeVisible()
    await expect(dialogo).toBeVisible() // el diálogo sigue abierto
    const despues = await contarProductos()
    expect(despues).toBe(antes)
  })

  test('edición: cambia nombre y precio de un producto existente', async ({ page }) => {
    const nuevo = `Café E2E ${sufijo}`
    await page.goto('/productos')
    await page.getByRole('button', { name: 'Editar Café con leche' }).click()
    const dialogo = page.getByRole('dialog')
    await dialogo.getByLabel('Nombre').fill(nuevo)
    await dialogo.getByLabel('Precio de venta').fill('2500')
    await dialogo.getByRole('button', { name: 'Guardar' }).click()

    await expect(dialogo).toBeHidden()
    const p = await buscarProducto(nuevo)
    expect(p).not.toBeNull()
    expect(p!.precio).toBe(250000) // $2500
  })

  test('importación: sube un CSV y crea los productos', async ({ page }) => {
    const nombre = `E2E Import ${sufijo}`
    const csv = ['nombre,codigo,precio', `${nombre},,750`].join('\n')
    await page.goto('/productos')
    await page.getByRole('button', { name: /Importar productos/ }).click()
    await page.locator('#csv').setInputFiles({
      name: 'import.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv, 'utf8'),
    })
    // Preview, then confirm the import.
    const importar = page.getByRole('button', { name: /^Importar \d+ producto/ })
    await importar.click()
    await expect(page.getByText(/producto importado|productos importados/)).toBeVisible()

    const p = await buscarProducto(nombre)
    expect(p).not.toBeNull()
    expect(p!.precio).toBe(75000) // $750
  })
})
