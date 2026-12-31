import { test } from '@playwright/test'
import { and, eq, isNull } from 'drizzle-orm'
import { DEV_ADMIN_EMAIL } from '../scripts/dev-constants'
import { codigosRecuperacion, perfiles } from '../lib/server/db/schema'
import { conDb, expect } from './fixtures'

/** Hashes of the admin's unused recovery codes. */
const codigosSinUsar = () =>
  conDb(async (db) => {
    const [p] = await db
      .select({ id: perfiles.id })
      .from(perfiles)
      .where(eq(perfiles.email, DEV_ADMIN_EMAIL))
      .limit(1)
    const rows = await db
      .select({ hash: codigosRecuperacion.codigoHash })
      .from(codigosRecuperacion)
      .where(and(eq(codigosRecuperacion.perfilId, p!.id), isNull(codigosRecuperacion.usadoEn)))
    return rows.map((r) => r.hash)
  })

test.describe('mi cuenta (2FA)', () => {
  test('regenerar los códigos de recuperación reemplaza los anteriores', async ({ page }) => {
    const antes = await codigosSinUsar()

    await page.goto('/cuenta')
    await expect(page.getByRole('heading', { name: /Códigos de recuperación/ })).toBeVisible()
    await page.getByRole('button', { name: 'Generar códigos nuevos' }).click()
    await page.getByRole('button', { name: 'Sí, generar nuevos' }).click()
    await expect(
      page.getByText('Se generaron 10 códigos nuevos. Los anteriores ya no sirven.'),
    ).toBeVisible()
    await expect(page.locator('section code')).toHaveCount(10)

    const despues = await codigosSinUsar()
    expect(despues).toHaveLength(10)
    // Los nuevos no se solapan con los que había: los anteriores ya no sirven.
    expect(despues.filter((h) => antes.includes(h))).toEqual([])
  })
})
