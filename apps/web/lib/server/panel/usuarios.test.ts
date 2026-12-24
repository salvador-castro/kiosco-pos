import { and, eq, isNull } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { crearDbPrueba } from '../../../db/testing'
import { comercios, perfiles, perfilSedes, sedes, sesiones } from '../db/schema'
import type { DbLike } from '../db/tipo'
import { cambiarActivoUsuario, cambiarSedesUsuario, listarUsuariosPanel } from './usuarios'

let db: DbLike
let comercioId = ''
const u: Record<string, string> = {}
const sede: Record<string, string> = {}
const actor = (rol: 'admin' | 'duenio', perfilId = rol === 'admin' ? u.admin! : u.duenio!) => ({
  comercioId,
  perfilId,
  rol,
})

beforeAll(async () => {
  ;({ db } = await crearDbPrueba())
  const [c] = await db.insert(comercios).values({ razonSocial: 'Buffet' }).returning()
  comercioId = c!.id
  for (const [k, nombre, codigo] of [
    ['cam', 'Campus', 'CAM'],
    ['med', 'Medrano', 'MED'],
  ] as const) {
    const [s] = await db.insert(sedes).values({ comercioId, nombre, codigo }).returning()
    sede[k] = s!.id
  }
  for (const [k, nombre, rol, email] of [
    ['admin', 'Admin', 'admin', 'a@b.com'],
    ['duenio', 'Dueño', 'duenio', 'd@b.com'],
    ['ana', 'Ana', 'cajero', null],
  ] as const) {
    const [p] = await db
      .insert(perfiles)
      .values({ comercioId, nombre, rol, email, pinHash: email ? null : '$2b$10$x' })
      .returning()
    u[k] = p!.id
  }
  await db.insert(perfilSedes).values({ comercioId, perfilId: u.ana!, sedeId: sede.cam! })
  await db.insert(sesiones).values({
    tokenHash: 'h',
    perfilId: u.duenio!,
    comercioId,
    expiraEn: new Date(Date.now() + 3_600_000),
  })
}, 60_000)

describe('usuarios en el panel', () => {
  it('lista roles, sedes y si tienen PIN (sin el hash)', async () => {
    const l = await listarUsuariosPanel(db, comercioId)
    const ana = l.find((x) => x.nombre === 'Ana')
    expect(ana).toMatchObject({ rol: 'cajero', tienePin: true, sedes: [{ nombre: 'Campus' }] })
    expect(JSON.stringify(l)).not.toContain('$2b$')
  })

  it('cambia las sedes de un cajero; admin y dueño trabajan en todas', async () => {
    await cambiarSedesUsuario(db, actor('duenio'), u.ana!, [sede.med!])
    const vivas = await db
      .select()
      .from(perfilSedes)
      .where(and(eq(perfilSedes.perfilId, u.ana!), isNull(perfilSedes.deletedAt)))
    expect(vivas.map((v) => v.sedeId)).toEqual([sede.med])
    await expect(cambiarSedesUsuario(db, actor('duenio'), u.ana!, [])).rejects.toMatchObject({
      status: 400,
    })
    await expect(
      cambiarSedesUsuario(db, actor('admin'), u.duenio!, [sede.cam!]),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('desactivar cierra sus sesiones; las reglas de la caja valen acá', async () => {
    await expect(cambiarActivoUsuario(db, actor('duenio'), u.admin!, false)).rejects.toMatchObject({
      status: 403,
    })
    await expect(cambiarActivoUsuario(db, actor('admin'), u.admin!, false)).rejects.toMatchObject({
      status: 409,
    })
    await cambiarActivoUsuario(db, actor('admin'), u.duenio!, false)
    const [p] = await db.select().from(perfiles).where(eq(perfiles.id, u.duenio!))
    expect(p?.activo).toBe(false)
    const [s] = await db.select().from(sesiones).where(eq(sesiones.perfilId, u.duenio!))
    expect(s?.revocadaEn).not.toBeNull()
    await cambiarActivoUsuario(db, actor('admin'), u.duenio!, true)
  })
})
