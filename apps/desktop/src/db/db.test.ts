import { newId } from '@kiosco/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import * as s from './schema'
import { createTestDb } from './testing'

async function fixture() {
  const { db } = createTestDb()
  const ids = { sede: newId(), caja: newId(), perfil: newId(), sesion: newId(), producto: newId() }
  await db.batch([
    db.insert(s.sedes).values({ id: ids.sede, nombre: 'Medrano', codigo: 'MED' }),
    db.insert(s.cajas).values({ id: ids.caja, sedeId: ids.sede, nombre: 'Caja 1', numero: 1 }),
    db
      .insert(s.perfiles)
      .values({ id: ids.perfil, nombre: 'Ana', rol: 'cajero', pinHash: '$2b$10$x' }),
    db.insert(s.sesionesCaja).values({
      id: ids.sesion,
      sedeId: ids.sede,
      cajaId: ids.caja,
      numero: 1,
      perfilAperturaId: ids.perfil,
    }),
    db.insert(s.productos).values({
      id: ids.producto,
      nombre: 'Queso por kg',
      unidadVenta: 'kg',
      precioVenta: 1_234_567,
    }),
  ])
  return { db, ids }
}

describe('esquema local + proxy Drizzle', () => {
  it('lee con los tipos mapeados (booleans, defaults, timestamps ISO)', async () => {
    const { db, ids } = await fixture()
    const p = await db.query.productos.findFirst({ where: eq(s.productos.id, ids.producto) })
    expect(p).toMatchObject({
      unidadVenta: 'kg',
      precioVenta: 1_234_567,
      alicuotaIvaBps: 2100,
      controlaStock: true,
      activo: true,
      version: 1,
      deletedAt: null,
    })
    expect(p?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  })

  it('get sin resultados devuelve undefined', async () => {
    const { db } = await fixture()
    const r = await db.select().from(s.productos).where(eq(s.productos.id, 'nada')).get()
    expect(r).toBeUndefined()
  })

  it('batch es atómico: si falla un statement no queda nada', async () => {
    const { db, ids } = await fixture()
    const venta = {
      sedeId: ids.sede,
      cajaId: ids.caja,
      sesionId: ids.sesion,
      perfilId: ids.perfil,
    }
    await expect(
      db.batch([
        db.insert(s.ventas).values({ id: newId(), ...venta, numero: 1, subtotal: 100, total: 100 }),
        // total ≠ subtotal − descuento → CHECK falla
        db.insert(s.ventas).values({ id: newId(), ...venta, numero: 2, subtotal: 100, total: 90 }),
      ]),
    ).rejects.toThrow()
    expect(await db.$count(s.ventas)).toBe(0)
  })

  it('stock_actual suma movimientos en milésimas', async () => {
    const { db, ids } = await fixture()
    await db.batch([
      db.insert(s.movimientosStock).values({
        id: newId(),
        productoId: ids.producto,
        sedeId: ids.sede,
        tipo: 'compra',
        cantidad: 5_000,
      }),
      db.insert(s.movimientosStock).values({
        id: newId(),
        productoId: ids.producto,
        sedeId: ids.sede,
        tipo: 'venta',
        cantidad: -250,
      }),
      db.insert(s.movimientosStock).values({
        id: newId(),
        productoId: ids.producto,
        sedeId: ids.sede,
        tipo: 'merma',
        cantidad: -100,
        motivo: 'Vencido',
      }),
    ])
    const [row] = await db.select().from(s.stockActual)
    expect(row).toEqual({ productoId: ids.producto, sedeId: ids.sede, stock: 4_650 })
  })

  it('eventos_seguridad guarda el detalle como JSON', async () => {
    const { db, ids } = await fixture()
    const detalle = { producto_id: ids.producto, cantidad: 250, monto: 308_642 }
    await db.insert(s.eventosSeguridad).values({
      id: newId(),
      sedeId: ids.sede,
      cajaId: ids.caja,
      perfilId: ids.perfil,
      tipo: 'item_quitado',
      detalle,
    })
    const ev = await db.query.eventosSeguridad.findFirst()
    expect(ev?.detalle).toEqual(detalle)
    expect(ev?.autorizadoPor).toBeNull()
  })

  it('códigos de barra únicos entre filas vivas (se puede reusar uno borrado)', async () => {
    const { db, ids } = await fixture()
    const codigo = { productoId: ids.producto, codigo: '7790001000011' }
    const borrado = newId()
    await db.insert(s.productoCodigos).values({ id: borrado, ...codigo })
    await expect(db.insert(s.productoCodigos).values({ id: newId(), ...codigo })).rejects.toThrow()
    await db
      .update(s.productoCodigos)
      .set({ deletedAt: sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))` })
      .where(eq(s.productoCodigos.id, borrado))
    await expect(
      db.insert(s.productoCodigos).values({ id: newId(), ...codigo }),
    ).resolves.toBeDefined()
  })

  it('db.transaction() está bloqueado', async () => {
    const { db } = await fixture()
    expect(() => db.transaction(async () => {})).toThrow(/db.batch/)
  })
})
