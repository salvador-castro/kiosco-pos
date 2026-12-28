import { and, eq, isNull } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { crearDbPrueba } from '../../../db/testing'
import { comercios, credenciales, perfiles, perfilSedes, sedes, sesiones } from '../db/schema'
import type { DbLike } from '../db/tipo'
import {
  cambiarActivoUsuario,
  cambiarPasswordUsuario,
  cambiarSedesUsuario,
  crearUsuarioPanel,
  editarUsuarioPanel,
  eliminarUsuarioPanel,
  listarUsuariosPanel,
} from './usuarios'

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
    const l = await listarUsuariosPanel(db, actor('admin'))
    const ana = l.find((x) => x.nombre === 'Ana')
    expect(ana).toMatchObject({ rol: 'cajero', tienePin: true, sedes: [{ nombre: 'Campus' }] })
    expect(JSON.stringify(l)).not.toContain('$2b$')
  })

  it('cada uno ve su rol o para abajo: el dueño no ve a los admins', async () => {
    const paraAdmin = await listarUsuariosPanel(db, actor('admin'))
    expect(paraAdmin.map((x) => x.rol)).toEqual(
      expect.arrayContaining(['admin', 'duenio', 'cajero']),
    )
    const paraDuenio = await listarUsuariosPanel(db, actor('duenio'))
    expect(paraDuenio.some((x) => x.rol === 'admin')).toBe(false)
    expect(paraDuenio.map((x) => x.rol)).toEqual(expect.arrayContaining(['duenio', 'cajero']))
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

describe('usuarios: alta, edición, contraseña y baja desde el panel', () => {
  it('crea un dueño con email + contraseña (deja credenciales para el panel)', async () => {
    const { id } = await crearUsuarioPanel(db, actor('admin'), {
      nombre: 'Dueño Nuevo',
      rol: 'duenio',
      sedes: [],
      pin: '481526',
      pinConfirmacion: '481526',
      email: 'nuevo@b.com',
      password: 'contrasena-larga-1',
    })
    const [p] = await db.select().from(perfiles).where(eq(perfiles.id, id))
    expect(p?.email).toBe('nuevo@b.com')
    const [cred] = await db.select().from(credenciales).where(eq(credenciales.perfilId, id))
    expect(cred?.passwordHash).toBeTruthy()
    expect(cred?.passwordHash).not.toContain('contrasena')
  })

  it('un cajero no lleva email ni credenciales de panel', async () => {
    const { id } = await crearUsuarioPanel(db, actor('admin'), {
      nombre: 'Caja Dos',
      rol: 'cajero',
      sedes: [sede.cam!],
      pin: '4812',
      pinConfirmacion: '4812',
      email: '',
      password: '',
    })
    const [p] = await db.select().from(perfiles).where(eq(perfiles.id, id))
    expect(p?.email).toBeNull()
    const creds = await db.select().from(credenciales).where(eq(credenciales.perfilId, id))
    expect(creds).toHaveLength(0)
  })

  it('rechaza un dueño sin contraseña válida y un email repetido', async () => {
    await expect(
      crearUsuarioPanel(db, actor('admin'), {
        nombre: 'Sin Clave',
        rol: 'duenio',
        sedes: [],
        pin: '481526',
        pinConfirmacion: '481526',
        email: 'x@b.com',
        password: 'corta',
      }),
    ).rejects.toThrow()
    await expect(
      crearUsuarioPanel(db, actor('admin'), {
        nombre: 'Email Repetido',
        rol: 'duenio',
        sedes: [],
        pin: '481526',
        pinConfirmacion: '481526',
        email: 'a@b.com',
        password: 'contrasena-larga-1',
      }),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('edita nombre, email y sede; pasar cajero→encargado exige PIN nuevo', async () => {
    const { id } = await crearUsuarioPanel(db, actor('admin'), {
      nombre: 'Para Editar',
      rol: 'cajero',
      sedes: [sede.cam!],
      pin: '4812',
      pinConfirmacion: '4812',
      email: '',
      password: '',
    })
    await expect(
      editarUsuarioPanel(db, actor('admin'), id, {
        nombre: 'Para Editar',
        rol: 'encargado',
        sedes: [sede.cam!],
        email: '',
      }),
    ).rejects.toMatchObject({ status: 400 })
    await editarUsuarioPanel(db, actor('admin'), id, {
      nombre: 'Editado',
      rol: 'encargado',
      sedes: [sede.med!],
      email: '',
      pin: '739165',
      pinConfirmacion: '739165',
    })
    const [p] = await db.select().from(perfiles).where(eq(perfiles.id, id))
    expect(p).toMatchObject({ nombre: 'Editado', rol: 'encargado' })
    const vivas = await db
      .select()
      .from(perfilSedes)
      .where(and(eq(perfilSedes.perfilId, id), isNull(perfilSedes.deletedAt)))
    expect(vivas.map((v) => v.sedeId)).toEqual([sede.med])
  })

  it('setea la contraseña de un dueño que todavía no la tenía', async () => {
    const { id } = await crearUsuarioPanel(db, actor('admin'), {
      nombre: 'Dueño Sin Clave',
      rol: 'duenio',
      sedes: [],
      pin: '481526',
      pinConfirmacion: '481526',
      email: 'dsc@b.com',
      password: 'contrasena-larga-1',
    })
    await db.delete(credenciales).where(eq(credenciales.perfilId, id))
    await cambiarPasswordUsuario(db, actor('admin'), id, {
      password: 'otra-contrasena-12',
      passwordConfirmacion: 'otra-contrasena-12',
    })
    const [cred] = await db.select().from(credenciales).where(eq(credenciales.perfilId, id))
    expect(cred?.passwordHash).toBeTruthy()
  })

  it('elimina (soft) y cierra sus sesiones; no al último admin ni a uno mismo', async () => {
    const { id } = await crearUsuarioPanel(db, actor('admin'), {
      nombre: 'Baja',
      rol: 'cajero',
      sedes: [sede.cam!],
      pin: '4812',
      pinConfirmacion: '4812',
      email: '',
      password: '',
    })
    await db.insert(sesiones).values({
      tokenHash: 'baja-h',
      perfilId: id,
      comercioId,
      expiraEn: new Date(Date.now() + 3_600_000),
    })
    await eliminarUsuarioPanel(db, actor('admin'), id)
    const [p] = await db.select().from(perfiles).where(eq(perfiles.id, id))
    expect(p?.deletedAt).not.toBeNull()
    const [s] = await db.select().from(sesiones).where(eq(sesiones.perfilId, id))
    expect(s?.revocadaEn).not.toBeNull()
    await expect(eliminarUsuarioPanel(db, actor('admin'), u.admin!)).rejects.toMatchObject({
      status: 409,
    })
  })
})
