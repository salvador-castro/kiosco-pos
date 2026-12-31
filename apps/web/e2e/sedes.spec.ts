import { test } from '@playwright/test'
import { and, eq, isNull } from 'drizzle-orm'
import { cajas, sedes } from '../lib/server/db/schema'
import { conDb, expect } from './fixtures'

const sufijo = Date.now()
const SEDE = `E2E Sede ${sufijo}`
const SEDE_EDIT = `${SEDE} v2`
const COD = `EZ${String(sufijo).slice(-2)}` // ≤ 4 caracteres, único

const sedeDe = (nombre: string) =>
  conDb(async (db) => {
    const r = await db
      .select({ id: sedes.id, codigo: sedes.codigo })
      .from(sedes)
      .where(and(eq(sedes.nombre, nombre), isNull(sedes.deletedAt)))
      .limit(1)
    return r[0] ?? null
  })

const cajaDe = (sedeId: string, nombre: string) =>
  conDb(async (db) => {
    const r = await db
      .select({ id: cajas.id, numero: cajas.numero })
      .from(cajas)
      .where(and(eq(cajas.sedeId, sedeId), eq(cajas.nombre, nombre), isNull(cajas.deletedAt)))
      .limit(1)
    return r[0] ?? null
  })

test.describe('sedes y cajas (por UI)', () => {
  test('alta y edición de sede y de caja', async ({ page }) => {
    await page.goto('/sedes')

    // Alta de sede
    await page.locator('#sede-nombre').fill(SEDE)
    await page.locator('#sede-codigo').fill(COD)
    await page.getByRole('button', { name: 'Crear' }).click()
    await expect(page.getByText('Sede creada.')).toBeVisible()
    const s = await sedeDe(SEDE)
    expect(s).not.toBeNull()

    // Edición de sede (renombrar)
    await page
      .getByRole('heading', { name: new RegExp(SEDE) })
      .locator('xpath=following::button[normalize-space()="Editar"][1]')
      .click()
    const formSede = page.locator('form', { has: page.locator(`#es-nombre-${s!.id}`) })
    await formSede.locator(`#es-nombre-${s!.id}`).fill(SEDE_EDIT)
    await formSede.getByRole('button', { name: 'Guardar' }).click()
    await expect(page.getByText('Sede actualizada.')).toBeVisible()
    expect(await sedeDe(SEDE_EDIT)).not.toBeNull()
    expect(await sedeDe(SEDE)).toBeNull()

    // Alta de caja en esa sede
    const nombreCaja = 'Caja E2E'
    const formCaja = page.locator('form', { has: page.locator(`#caja-nombre-${s!.id}`) })
    await formCaja.locator(`#caja-nombre-${s!.id}`).fill(nombreCaja)
    await formCaja.getByRole('button', { name: 'Agregar' }).click()
    await expect(page.getByText('Caja creada.')).toBeVisible()
    const c = await cajaDe(s!.id, nombreCaja)
    expect(c).not.toBeNull()

    // Edición de caja (renombrar)
    const cajaEdit = 'Caja E2E v2'
    await page
      .getByRole('listitem')
      .filter({ hasText: nombreCaja })
      .getByRole('button', { name: 'Editar caja' })
      .click()
    const formEcaja = page.locator('form', { has: page.locator(`#ec-nombre-${c!.id}`) })
    await formEcaja.locator(`#ec-nombre-${c!.id}`).fill(cajaEdit)
    await formEcaja.getByRole('button', { name: 'Guardar' }).click()
    await expect(page.getByText('Caja actualizada.')).toBeVisible()
    expect(await cajaDe(s!.id, cajaEdit)).not.toBeNull()
    expect(await cajaDe(s!.id, nombreCaja)).toBeNull()
  })

  test('alta inválida: código de sede repetido muestra el error y no crea nada', async ({
    page,
  }) => {
    const antes = await conDb(async (db) => (await db.select({ id: sedes.id }).from(sedes)).length)
    await page.goto('/sedes')
    await page.locator('#sede-nombre').fill(`E2E Repetida ${sufijo}`)
    await page.locator('#sede-codigo').fill('MED') // ya lo usa la sede del seed
    await page.getByRole('button', { name: 'Crear' }).click()
    await expect(page.getByText(/ya lo usa otra sede/i)).toBeVisible()
    const despues = await conDb(
      async (db) => (await db.select({ id: sedes.id }).from(sedes)).length,
    )
    expect(despues).toBe(antes)
  })
})
