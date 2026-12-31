import { test, type Page } from '@playwright/test'
import { and, eq, isNull, like } from 'drizzle-orm'
import { categorias, productos } from '../lib/server/db/schema'
import { conDb, expect } from './fixtures'

const sufijo = Date.now()

const existeCategoria = (nombre: string) =>
  conDb(async (db) => {
    const r = await db
      .select({ id: categorias.id })
      .from(categorias)
      .where(and(eq(categorias.nombre, nombre), isNull(categorias.deletedAt)))
    return r[0]?.id ?? null
  })

/** Current (non-deleted) E2E category names, for exact set assertions. */
const categoriasE2E = () =>
  conDb(async (db) => {
    const r = await db
      .select({ nombre: categorias.nombre })
      .from(categorias)
      .where(and(like(categorias.nombre, `E2E Cat ${sufijo}%`), isNull(categorias.deletedAt)))
    return r.map((c) => c.nombre).sort()
  })

const celda = (page: Page, nombre: string) => page.getByRole('cell', { name: nombre, exact: true })
const fila = (page: Page, nombre: string) =>
  page.getByRole('row').filter({ has: celda(page, nombre) })

async function agregar(page: Page, boton: string, nombre: string) {
  await page.getByRole('button', { name: boton }).click()
  const d = page.getByRole('dialog')
  await d.getByLabel('Nombre').fill(nombre)
  await d.getByRole('button', { name: 'Agregar' }).click()
  await expect(d).toBeHidden()
}

test.describe('categorías y proveedores (CRUD por UI)', () => {
  test('categoría: alta, edición y borrado', async ({ page }) => {
    const nombre = `E2E Cat ${sufijo}`
    const renombrada = `${nombre} v2`
    await page.goto('/categorias')

    // Alta
    await agregar(page, 'Agregar categoría', nombre)
    await expect(page.getByText(new RegExp(`Se agregó «${nombre}»`))).toBeVisible()
    await expect(celda(page, nombre)).toBeVisible()
    expect(await categoriasE2E()).toEqual([nombre])

    // Edición (renombrar en el lugar)
    await fila(page, nombre).getByRole('button', { name: 'Editar' }).click()
    const d = page.getByRole('dialog')
    await expect(d.getByRole('heading', { name: /Editar/ })).toBeVisible()
    await d.getByLabel('Nombre').fill(renombrada)
    await d.getByRole('button', { name: 'Guardar' }).click()
    await expect(page.getByText('Cambios guardados.')).toBeVisible()
    // Esperar a que la UI recargue (la fila vieja ya no está) antes de leer la base.
    await expect(celda(page, renombrada)).toBeVisible()
    await expect(celda(page, nombre)).toHaveCount(0)
    expect(await categoriasE2E()).toEqual([renombrada])

    // Borrado
    await fila(page, renombrada).getByRole('button', { name: 'Eliminar' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Eliminar' }).click()
    await expect(page.getByText(new RegExp(`Se eliminó «${renombrada}»`))).toBeVisible()
    await expect(celda(page, renombrada)).toHaveCount(0)
    expect(await categoriasE2E()).toEqual([])
  })

  test('categoría con productos: al borrar, los productos quedan sin categoría', async ({
    page,
  }) => {
    const nombre = `E2E CatProd ${sufijo}`
    await page.goto('/categorias')
    await agregar(page, 'Agregar categoría', nombre)
    const catId = await existeCategoria(nombre)
    expect(catId).not.toBeNull()

    // Un producto del seed queda asociado a esta categoría (setup directo en la base).
    const prodId = await conDb(async (db) => {
      const [p] = await db.select({ id: productos.id }).from(productos).limit(1)
      await db.update(productos).set({ categoriaId: catId! }).where(eq(productos.id, p!.id))
      return p!.id
    })

    // La acción bajo prueba (borrado) va por la UI.
    await fila(page, nombre).getByRole('button', { name: 'Eliminar' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Eliminar' }).click()
    await expect(page.getByText(new RegExp(`Se eliminó «${nombre}»`))).toBeVisible()
    await expect(celda(page, nombre)).toHaveCount(0)

    const prod = await conDb(async (db) => {
      const [p] = await db
        .select({ id: productos.id, categoriaId: productos.categoriaId })
        .from(productos)
        .where(eq(productos.id, prodId))
      return p!
    })
    expect(prod.categoriaId).toBeNull() // el producto sigue, sin categoría
  })

  test('alta inválida: sin nombre no crea nada', async ({ page }) => {
    const antes = await conDb(
      async (db) => (await db.select({ id: categorias.id }).from(categorias)).length,
    )
    await page.goto('/categorias')
    await page.getByRole('button', { name: 'Agregar categoría' }).click()
    const d = page.getByRole('dialog')
    await d.getByRole('button', { name: 'Agregar' }).click()
    await expect(d).toBeVisible() // sigue abierto, no se envió
    const despues = await conDb(
      async (db) => (await db.select({ id: categorias.id }).from(categorias)).length,
    )
    expect(despues).toBe(antes)
  })

  test('proveedor: alta y borrado', async ({ page }) => {
    const nombre = `E2E Prov ${sufijo}`
    await page.goto('/proveedores')
    await agregar(page, 'Agregar proveedor', nombre)
    await expect(page.getByText(new RegExp(`Se agregó «${nombre}»`))).toBeVisible()
    await expect(celda(page, nombre)).toBeVisible()

    await fila(page, nombre).getByRole('button', { name: 'Eliminar' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Eliminar' }).click()
    await expect(page.getByText(new RegExp(`Se eliminó «${nombre}»`))).toBeVisible()
    await expect(celda(page, nombre)).toHaveCount(0)
  })
})
