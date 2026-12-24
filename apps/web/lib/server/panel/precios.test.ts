import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { crearDbPrueba } from '../../../db/testing'
import {
  categorias,
  comercios,
  config,
  eventosPanel,
  historialPrecios,
  perfiles,
  productos,
  productoSede,
  sedes,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import { actualizarPrecios } from './precios'
import { detalleProducto, editarProducto } from './producto'
import { listarProductosPanel } from './productos'

let db: DbLike
let actor = { comercioId: '', perfilId: '' }
let otro = ''
let bebidas = ''
const p: Record<string, string> = {}
const sede: Record<string, string> = {}

const producto = async (id: string) =>
  (await db.select().from(productos).where(eq(productos.id, id)))[0]!

beforeAll(async () => {
  ;({ db } = await crearDbPrueba())
  const [c] = await db.insert(comercios).values({ razonSocial: 'Buffet' }).returning()
  const [o] = await db.insert(comercios).values({ razonSocial: 'Otro' }).returning()
  otro = o!.id
  const [perfil] = await db
    .insert(perfiles)
    .values({ comercioId: c!.id, nombre: 'Dueño', rol: 'duenio', email: 'd@b.com' })
    .returning()
  actor = { comercioId: c!.id, perfilId: perfil!.id }
  for (const [k, nombre, codigo] of [
    ['cam', 'Campus', 'CAM'],
    ['med', 'Medrano', 'MED'],
  ] as const) {
    const [s] = await db.insert(sedes).values({ comercioId: c!.id, nombre, codigo }).returning()
    sede[k] = s!.id
  }
  const [cat] = await db
    .insert(categorias)
    .values({ comercioId: c!.id, nombre: 'Bebidas' })
    .returning()
  bebidas = cat!.id
  // Rounding of the comercio: up to $10.
  await db.insert(config).values([
    { comercioId: c!.id, clave: 'redondeo_paso', valor: 10_00 },
    { comercioId: c!.id, clave: 'redondeo_modo', valor: 'arriba' },
  ])
  const alta = async (nombre: string, v: Partial<typeof productos.$inferInsert>) => {
    const [x] = await db
      .insert(productos)
      .values({ comercioId: c!.id, nombre, precioVenta: 0, ...v })
      .returning()
    return x!.id
  }
  p.coca = await alta('Coca', {
    categoriaId: bebidas,
    costo: 500_00,
    margenBps: 5000,
    precioVenta: 750_00,
  })
  p.agua = await alta('Agua', { categoriaId: bebidas, costo: 300_00, precioVenta: 600_00 })
  p.alfajor = await alta('Alfajor', { costo: 400_00, precioVenta: 800_00 })
  await db.insert(productoSede).values({
    comercioId: c!.id,
    productoId: p.coca!,
    sedeId: sede.med!,
    precioVenta: 900_00,
  })
  await db.insert(productos).values({ comercioId: otro, nombre: 'Coca', precioVenta: 100_00 })
}, 60_000)

describe('actualización masiva de precios', () => {
  it('previsualiza sin tocar nada; los precios propios de sede no se tocan solos', async () => {
    const r = await actualizarPrecios(db, actor, {
      base: 'precio',
      porcentajeBps: 1_000,
      categoriaId: bebidas,
    })
    expect(r.aplicado).toBe(false)
    expect(r.productos).toBe(2)
    expect(r.propiosSinTocar).toBe(1)
    expect(r.muestra.map((c) => [c.nombre, c.sede, c.precioAnterior, c.precioNuevo])).toEqual([
      ['Agua', null, 600_00, 660_00],
      ['Coca', null, 750_00, 830_00], // 825 → 830 (rounding up to $10)
    ])
    const conPropios = await actualizarPrecios(db, actor, {
      base: 'precio',
      porcentajeBps: 1_000,
      categoriaId: bebidas,
      destino: { tipo: 'general', preciosPropios: 'aplicar' },
    })
    expect(conPropios.muestra.at(-1)).toMatchObject({ sede: 'Medrano', precioNuevo: 990_00 })
    expect((await producto(p.coca!)).precioVenta).toBe(750_00)
  })

  it('al confirmar escribe precios, historial con lote y evento; no toca otro comercio', async () => {
    const r = await actualizarPrecios(db, actor, {
      base: 'precio',
      porcentajeBps: 1_000,
      categoriaId: bebidas,
      destino: { tipo: 'general', preciosPropios: 'aplicar' },
      confirmar: true,
    })
    expect(r.aplicado).toBe(true)
    expect((await producto(p.coca!)).precioVenta).toBe(830_00)
    expect((await producto(p.alfajor!)).precioVenta).toBe(800_00)
    const precioSede = async (productoId: string, sedeId: string) =>
      (
        await db
          .select()
          .from(productoSede)
          .where(and(eq(productoSede.productoId, productoId), eq(productoSede.sedeId, sedeId)))
      )[0]?.precioVenta
    expect(await precioSede(p.coca!, sede.med!)).toBe(990_00)
    const h = await db.select().from(historialPrecios).where(eq(historialPrecios.loteId, r.loteId!))
    expect(h).toHaveLength(3)
    expect(h.every((x) => x.motivo === 'actualizacion_masiva')).toBe(true)
    const [ev] = await db
      .select()
      .from(eventosPanel)
      .where(eq(eventosPanel.tipo, 'precios_actualizados'))
    expect(ev?.detalle).toMatchObject({ cambios: 3, porcentajeBps: 1_000 })
    const [ajeno] = await db.select().from(productos).where(eq(productos.comercioId, otro))
    expect(ajeno?.precioVenta).toBe(100_00)

    // A fixed amount only in Campus: it gets its own price; the general one stays.
    await actualizarPrecios(db, actor, {
      base: 'precio',
      monto: 50_00,
      busqueda: 'Agua',
      destino: { tipo: 'sedes', sedeIds: [sede.cam!] },
      confirmar: true,
    })
    expect((await producto(p.agua!)).precioVenta).toBe(660_00)
    expect(await precioSede(p.agua!, sede.cam!)).toBe(710_00)
  })

  it('quitar los precios propios de sede los deja en el general', async () => {
    await actualizarPrecios(db, actor, {
      base: 'precio',
      monto: 10_00,
      categoriaId: bebidas,
      destino: { tipo: 'general', preciosPropios: 'quitar' },
      confirmar: true,
    })
    const propios = await db
      .select()
      .from(productoSede)
      .where(eq(productoSede.comercioId, actor.comercioId))
    expect(propios.every((x) => x.precioVenta === null)).toBe(true)
    expect((await producto(p.coca!)).precioVenta).toBe(840_00)
  })

  it('por costo: con margen el precio lo sigue; sin margen queda igual', async () => {
    const r = await actualizarPrecios(db, actor, {
      base: 'costo',
      porcentajeBps: 2_000,
      busqueda: 'a',
      confirmar: true,
    })
    expect(r.sinMargen).toBe(2) // Agua, Alfajor
    const coca = await producto(p.coca!)
    expect([coca.costo, coca.precioVenta]).toEqual([600_00, 900_00])
    const agua = await producto(p.agua!)
    expect([agua.costo, agua.precioVenta]).toEqual([360_00, 670_00])
  })
})

describe('edición de un producto', () => {
  it('cambia valores generales y por sede, con historial', async () => {
    const d = await detalleProducto(db, actor.comercioId, p.alfajor!)
    expect(d.sedes.map((s) => [s.nombre, s.habilitado, s.precioVenta])).toEqual([
      ['Campus', true, null],
      ['Medrano', true, null],
    ])
    await editarProducto(db, actor, p.alfajor!, {
      ...d.producto,
      nombre: 'Alfajor triple',
      precioVenta: 850_00,
      sedes: [
        { sedeId: sede.cam!, habilitado: false, precioVenta: null, stockMinimo: null },
        { sedeId: sede.med!, habilitado: true, precioVenta: 950_00, stockMinimo: 3_000 },
      ],
    })
    const e = await detalleProducto(db, actor.comercioId, p.alfajor!)
    expect(e.producto).toMatchObject({ nombre: 'Alfajor triple', precioVenta: 850_00 })
    expect(e.sedes.map((s) => [s.nombre, s.habilitado, s.precioVenta, s.stockMinimo])).toEqual([
      ['Campus', false, null, null],
      ['Medrano', true, 950_00, 3_000],
    ])
    const h = await db
      .select()
      .from(historialPrecios)
      .where(and(eq(historialPrecios.productoId, p.alfajor!), eq(historialPrecios.motivo, 'panel')))
    expect(h.map((x) => [x.sedeId, x.precioNuevo]).sort()).toEqual(
      [
        [null, 850_00],
        [sede.med!, 950_00],
      ].sort(),
    )
  })

  it('no edita productos de otro comercio ni acepta referencias ajenas', async () => {
    const [ajeno] = await db.select().from(productos).where(eq(productos.comercioId, otro))
    const d = await detalleProducto(db, actor.comercioId, p.agua!)
    await expect(
      editarProducto(db, actor, ajeno!.id, { ...d.producto, sedes: [] }),
    ).rejects.toMatchObject({ status: 404 })
    const [catAjena] = await db
      .insert(categorias)
      .values({ comercioId: otro, nombre: 'X' })
      .returning()
    await expect(
      editarProducto(db, actor, p.agua!, { ...d.producto, categoriaId: catAjena!.id, sedes: [] }),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('marca como revisado un producto creado por un encargado', async () => {
    await db.update(productos).set({ revisionPendiente: true }).where(eq(productos.id, p.agua!))
    const pendientes = await listarProductosPanel(db, actor.comercioId, '', { pendientes: true })
    expect(pendientes.map((x) => x.nombre)).toEqual(['Agua'])
    const d = await detalleProducto(db, actor.comercioId, p.agua!)
    // Editing without the flag keeps it pending.
    await editarProducto(db, actor, p.agua!, { ...d.producto, sedes: [] })
    expect((await producto(p.agua!)).revisionPendiente).toBe(true)
    await editarProducto(db, actor, p.agua!, { ...d.producto, revisado: true, sedes: [] })
    expect((await producto(p.agua!)).revisionPendiente).toBe(false)
    expect(await listarProductosPanel(db, actor.comercioId, '', { pendientes: true })).toEqual([])
  })
})
