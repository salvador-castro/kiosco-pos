import { test } from '@playwright/test'
import { eq } from 'drizzle-orm'
import { sedes } from '../lib/server/db/schema'
import { conDb, expect } from './fixtures'

const CUIT = '33714415749' // CUIT válido del Bufet (solo datos fiscales, nunca se emite)

const sedeConCuit = (cuit: string) =>
  conDb(async (db) => {
    const r = await db
      .select({
        id: sedes.id,
        razonSocial: sedes.razonSocial,
        inicioActividades: sedes.inicioActividades,
      })
      .from(sedes)
      .where(eq(sedes.cuit, cuit))
      .limit(1)
    return r[0] ?? null
  })

const sedeConRazon = (razon: string) =>
  conDb(async (db) => {
    const r = await db
      .select({ id: sedes.id })
      .from(sedes)
      .where(eq(sedes.razonSocial, razon))
      .limit(1)
    return r[0] ?? null
  })

test.describe('facturación (ARCA simulado, sin emitir)', () => {
  test('la pantalla de facturación carga su estado sin emitir nada', async ({ page }) => {
    await page.goto('/facturacion')
    await expect(page.getByRole('heading', { name: 'Facturación electrónica' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Comprobantes a revisar' })).toBeVisible()
    // Sin certificados cargados, "Traer de ARCA" no puede dispararse (no hay llamada a ARCA).
  })

  test('cargar datos fiscales de una sede (sin emitir comprobantes)', async ({ page }) => {
    const razon = 'Bufet Fiscal E2E'
    await page.goto('/facturacion')
    await page.getByRole('button', { name: 'Cargar datos fiscales' }).first().click()
    const form = page.locator('form', { hasText: 'Datos del emisor' })
    await expect(form.getByRole('button', { name: 'Traer de ARCA' })).toBeDisabled() // sin certificado
    await form.getByRole('textbox').nth(0).fill(razon) // Razón social
    await form.getByPlaceholder('Cargá primero un certificado').fill(CUIT) // CUIT
    await form.getByRole('combobox').selectOption('exento') // Condición IVA
    await form.getByPlaceholder('1').fill('1') // Punto de venta

    // Sin "Inicio de actividades" no se guarda: es obligatorio para el emisor fiscal.
    await form.getByRole('button', { name: 'Guardar' }).click()
    await expect(form.getByText('Ingresá la fecha de inicio de actividades')).toBeVisible()
    expect(await sedeConCuit(CUIT)).toBeNull()

    // Con la fecha, guarda.
    await form.locator('input[type="date"]').fill('2014-03-28')
    await form.getByRole('button', { name: 'Guardar' }).click()
    await expect(page.getByText(/Datos fiscales de .* guardados/)).toBeVisible()
    const sede = await sedeConCuit(CUIT)
    expect(sede).not.toBeNull()
    expect(sede!.razonSocial).toBe(razon)
    expect(sede!.inicioActividades).toBe('2014-03-28')
  })

  test('datos fiscales inválidos: sin CUIT muestra el error y no guarda nada', async ({ page }) => {
    const razon = 'Invalida E2E'
    await page.goto('/facturacion')
    await page.getByRole('button', { name: 'Cargar datos fiscales' }).first().click()
    const form = page.locator('form', { hasText: 'Datos del emisor' })
    await form.getByRole('textbox').nth(0).fill(razon) // razón social…
    await form.getByPlaceholder('Cargá primero un certificado').fill('') // …pero sin CUIT
    await form.locator('input[type="date"]').fill('2014-03-28') // con fecha, para aislar el error de CUIT
    await form.getByRole('button', { name: 'Guardar' }).click()

    await expect(page.getByText(/Ingresá el CUIT/i)).toBeVisible()
    expect(await sedeConRazon(razon)).toBeNull()
  })
})
