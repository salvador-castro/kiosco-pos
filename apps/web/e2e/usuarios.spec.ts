import { test, type Page } from '@playwright/test'
import { and, eq, isNull } from 'drizzle-orm'
import { DEV_ADMIN_EMAIL } from '../scripts/dev-constants'
import { credenciales, perfiles } from '../lib/server/db/schema'
import { codigoTotp, conDb, expect } from './fixtures'

const sufijo = Date.now()

/** User row located by its name cell (avoids matching role/sede columns of other rows). */
const filaUsuario = (page: Page, nombre: string | RegExp) =>
  page.getByRole('row').filter({ has: page.getByRole('cell', { name: nombre }) })

const perfilPorEmail = (email: string) =>
  conDb(async (db) => {
    const r = await db
      .select({ id: perfiles.id, rol: perfiles.rol, activo: perfiles.activo })
      .from(perfiles)
      .where(and(eq(perfiles.email, email), isNull(perfiles.deletedAt)))
      .limit(1)
    return r[0] ?? null
  })

const perfilPorNombre = (nombre: string) =>
  conDb(async (db) => {
    const r = await db
      .select({ id: perfiles.id, activo: perfiles.activo, pinHash: perfiles.pinHash })
      .from(perfiles)
      .where(and(eq(perfiles.nombre, nombre), isNull(perfiles.deletedAt)))
      .limit(1)
    return r[0] ?? null
  })

const passwordHashDe = (perfilId: string) =>
  conDb(async (db) => {
    const r = await db
      .select({ h: credenciales.passwordHash })
      .from(credenciales)
      .where(eq(credenciales.perfilId, perfilId))
      .limit(1)
    return r[0]?.h ?? null
  })

test.describe('usuarios (gestión por UI)', () => {
  test('alta, cambio de contraseña (entrando con la nueva) y cambio de PIN', async ({
    page,
    browser,
  }) => {
    const nombre = `E2E Dueño ${sufijo}`
    const email = `e2e${sufijo}@dev.local`
    const pass1 = 'ClaveInicial123'
    const pass2 = 'ClaveNuevaE2E456'

    // --- Alta de un usuario de panel (rol dueño) ---
    await page.goto('/usuarios')
    await page.getByRole('button', { name: 'Nuevo usuario' }).click()
    const alta = page.getByRole('dialog')
    await alta.locator('#nu-nombre').fill(nombre)
    await alta.locator('#nu-rol').selectOption('duenio')
    await alta.locator('#nu-email').fill(email)
    await alta.locator('#nu-password').fill(pass1)
    await alta.locator('#nu-pin').fill('295170')
    await alta.locator('#nu-pin2').fill('295170')
    await alta.getByRole('button', { name: 'Crear' }).click()
    await expect(page.getByText(`Usuario ${nombre} creado`)).toBeVisible()

    const creado = await perfilPorEmail(email)
    expect(creado).not.toBeNull()
    expect(creado!.rol).toBe('duenio')
    expect(creado!.activo).toBe(true)
    const hash1 = await passwordHashDe(creado!.id)

    // --- Cambio de contraseña ---
    await filaUsuario(page, nombre).getByRole('button', { name: 'Editar' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Cambiar contraseña' }).click()
    const pwd = page.getByRole('dialog')
    await pwd.locator('#pwd-nueva').fill(pass2)
    await pwd.locator('#pwd-rep').fill(pass2)
    await pwd.getByRole('button', { name: 'Guardar' }).click()
    await expect(page.getByText(`Contraseña de ${nombre} actualizada`)).toBeVisible()
    expect(await passwordHashDe(creado!.id)).not.toBe(hash1) // la contraseña cambió

    // --- Entrar con la contraseña nueva (primer ingreso: enrolamiento de 2FA) ---
    const ctx = await browser.newContext({ storageState: undefined })
    const otra = await ctx.newPage()
    await otra.goto('/login')
    await otra.fill('#email', email)
    await otra.fill('#password', pass2)
    await otra.getByRole('button', { name: /Ingresar/ }).click()
    // Paso de enrolamiento: leer el secreto mostrado y calcular el código.
    const secreto = (await otra.locator('code').first().innerText()).replace(/\s/g, '')
    await otra.fill('#codigo', codigoTotp(secreto))
    await otra.getByRole('button', { name: /Verificar/ }).click()
    // Credenciales aceptadas + 2FA enrolado: muestra los códigos de recuperación.
    await expect(otra.getByText(/Guardá estos códigos de recuperación/i)).toBeVisible()
    await ctx.close()

    // --- Cambio de PIN (de otro usuario: un cajero del seed) ---
    const cajeroAntes = await perfilPorNombre('Cajero Campus')
    await page.goto('/usuarios')
    await filaUsuario(page, 'Cajero Campus').getByRole('button', { name: 'Editar' }).click()
    const edic = page.getByRole('dialog')
    await edic.locator('#nu-pin').fill('2958')
    await edic.locator('#nu-pin2').fill('2958')
    await edic.getByRole('button', { name: 'Guardar' }).click()
    await expect(page.getByText(/Usuario Cajero Campus actualizado/)).toBeVisible()
    const cajeroDespues = await perfilPorNombre('Cajero Campus')
    expect(cajeroDespues!.pinHash).not.toBe(cajeroAntes!.pinHash) // el PIN cambió
  })

  test('desactivar y reactivar a otro usuario', async ({ page }) => {
    const nombre = 'Encargada Medrano'
    await page.goto('/usuarios')

    // Desactivar
    await filaUsuario(page, nombre).getByRole('button', { name: 'Desactivar' }).click()
    await expect(page.getByText(`${nombre} quedó inactivo`)).toBeVisible()
    expect((await perfilPorNombre(nombre))!.activo).toBe(false)

    // Reactivar
    await filaUsuario(page, nombre).getByRole('button', { name: 'Activar' }).click()
    await expect(page.getByText(`${nombre} está activo otra vez`)).toBeVisible()
    expect((await perfilPorNombre(nombre))!.activo).toBe(true)
  })

  test('no se puede dejar el sistema sin un administrador activo', async ({ page }) => {
    // El único admin (con el que estamos logueados) intenta degradarse a dueño: se rechaza.
    const admin = await perfilPorEmail(DEV_ADMIN_EMAIL)
    expect(admin!.rol).toBe('admin')
    await page.goto('/usuarios')
    await filaUsuario(page, /\(vos\)/)
      .getByRole('button', { name: 'Editar' })
      .click()
    const d = page.getByRole('dialog')
    await d.locator('#nu-rol').selectOption('duenio')
    await d.getByRole('button', { name: 'Guardar' }).click()
    await expect(page.getByText(/al menos un administrador activo/i)).toBeVisible()
    expect((await perfilPorEmail(DEV_ADMIN_EMAIL))!.rol).toBe('admin') // sigue siendo admin
  })

  test('alta inválida: contraseña corta muestra el error y no crea nada', async ({ page }) => {
    const email = `e2ebad${sufijo}@dev.local`
    await page.goto('/usuarios')
    await page.getByRole('button', { name: 'Nuevo usuario' }).click()
    const d = page.getByRole('dialog')
    await d.locator('#nu-nombre').fill(`E2E Malo ${sufijo}`)
    await d.locator('#nu-rol').selectOption('duenio')
    await d.locator('#nu-email').fill(email)
    await d.locator('#nu-password').fill('corta') // < 12 caracteres
    await d.locator('#nu-pin').fill('295170')
    await d.locator('#nu-pin2').fill('295170')
    await d.getByRole('button', { name: 'Crear' }).click()

    await expect(d).toBeVisible() // el diálogo sigue abierto: no se guardó
    expect(await perfilPorEmail(email)).toBeNull()
  })
})
