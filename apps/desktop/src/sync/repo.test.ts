import type { ProductoInput } from '@kiosco/shared'
import { describe, expect, it } from 'vitest'
import { actualizarProducto, crearProducto } from '../db/repos/productos'
import { setupConAdmin } from '../db/repos/testing'
import {
  aplicarPull,
  armarLotePush,
  detalleErroresSync,
  estadoCola,
  guardarSync,
  marcarResultadoPush,
} from './repo'

const T0 = new Date('2026-12-21T12:00:00.000Z')
const T1 = new Date('2026-12-21T12:01:00.000Z')

const PRODUCTO: ProductoInput = {
  nombre: 'Alfajor',
  categoriaId: null,
  proveedorId: null,
  unidadVenta: 'unidad',
  costo: 0,
  margenBps: null,
  precioVenta: 80_000,
  alicuotaIvaBps: 2100,
  stockMinimo: 0,
  controlaStock: false,
  activo: true,
  codigos: [],
  stockInicial: 0,
}

describe('cola de envío', () => {
  it('manda la fila actual una sola vez aunque haya varios cambios', async () => {
    const { db, actor } = await setupConAdmin()
    const id = await crearProducto(db, actor, PRODUCTO, T0)
    await actualizarProducto(db, actor, id, { ...PRODUCTO, precioVenta: 90_000 }, T1)
    const lote = await armarLotePush(db, T1)
    const prods = lote.cambios.filter((c) => c.tabla === 'productos')
    expect(prods).toHaveLength(1)
    const [prod] = prods
    if (!prod) throw new Error('sin producto')
    expect(prod.fila).toMatchObject({ id, precio_venta: 90_000, updated_at: T1.toISOString() })
    expect(lote.entradas.get(prod.id)).toHaveLength(2)

    await marcarResultadoPush(
      db,
      lote,
      { aceptados: lote.cambios.map((c) => c.id), rechazados: [] },
      T1,
    )
    expect((await estadoCola(db)).pendientes).toBe(0)
  })

  it('un rechazo espera y se reintenta, con el motivo a la vista', async () => {
    const { db, actor } = await setupConAdmin()
    await crearProducto(db, actor, PRODUCTO, T0)
    const lote = await armarLotePush(db, T0)
    const [primero, ...resto] = lote.cambios
    if (!primero) throw new Error('lote vacío')
    await marcarResultadoPush(
      db,
      lote,
      {
        aceptados: resto.map((c) => c.id),
        rechazados: [{ id: primero.id, codigo: 'duplicado', motivo: 'Ya existe' }],
      },
      T0,
    )
    expect(await estadoCola(db)).toEqual({
      pendientes: 1,
      conError: 1,
      ultimoError: 'duplicado: Ya existe',
    })
    expect((await armarLotePush(db, new Date(T0.getTime() + 20_000))).cambios).toHaveLength(0)
    expect((await armarLotePush(db, new Date(T0.getTime() + 31_000))).cambios).toHaveLength(1)
  })
})

describe('detalle de errores de sync', () => {
  it('sin errores, listas vacías', async () => {
    const { db } = await setupConAdmin()
    expect(await detalleErroresSync(db)).toEqual({ push: [], pull: [] })
  })

  it('lista los envíos rechazados con su motivo e intentos', async () => {
    const { db, actor } = await setupConAdmin()
    await crearProducto(db, actor, PRODUCTO, T0)
    const lote = await armarLotePush(db, T0)
    const [primero, ...resto] = lote.cambios
    if (!primero) throw new Error('lote vacío')
    await marcarResultadoPush(
      db,
      lote,
      {
        aceptados: resto.map((c) => c.id),
        rechazados: [{ id: primero.id, codigo: 'duplicado', motivo: 'Ya existe' }],
      },
      T0,
    )
    const { push, pull } = await detalleErroresSync(db)
    expect(pull).toEqual([])
    expect(push).toHaveLength(1)
    expect(push[0]).toMatchObject({
      tabla: primero.tabla,
      intentos: 1,
      ultimoError: 'duplicado: Ya existe',
    })
    expect(push[0]?.entidadId).toBeTruthy()
    expect(push[0]?.proximoIntentoEn).not.toBeNull()
  })

  it('lee los errores del último pull desde sync_state', async () => {
    const { db } = await setupConAdmin()
    const errores = [
      { tabla: 'productos', id: 'p-1', error: 'NOT NULL constraint failed' },
      { tabla: 'categorias', id: 'c-1', error: 'boom' },
    ]
    await guardarSync(db, 'errores_pull', JSON.stringify(errores))
    expect((await detalleErroresSync(db)).pull).toEqual(errores)
  })

  it('ignora un valor corrupto de errores_pull', async () => {
    const { db } = await setupConAdmin()
    await guardarSync(db, 'errores_pull', 'no es json')
    expect((await detalleErroresSync(db)).pull).toEqual([])
  })
})

describe('aplicar lo que baja', () => {
  it('no pisa una fila con un cambio local sin enviar', async () => {
    const { db, actor, sqlite } = await setupConAdmin()
    const id = await crearProducto(db, actor, PRODUCTO, T0)
    const fila = sqlite.prepare('select * from productos where id = ?').get(id) as Record<
      string,
      unknown
    >
    const r = await aplicarPull(db, {
      productos: [
        {
          ...fila,
          controla_stock: false,
          activo: true,
          revision_pendiente: false,
          precio_venta: 1,
          updated_at: '2027-01-01T00:00:00.000Z',
        },
      ],
    })
    expect(r.aplicadas).toBe(0)
    expect(
      (sqlite.prepare('select precio_venta from productos').get() as { precio_venta: number })
        .precio_venta,
    ).toBe(80_000)
  })

  it('si una fila choca en la base local, aplica el resto y anota el error', async () => {
    const { db, sqlite } = await setupConAdmin()
    const meta = {
      created_at: T0.toISOString(),
      updated_at: T0.toISOString(),
      deleted_at: null,
      version: 1,
    }
    await aplicarPull(db, { categorias: [{ id: 'cat-1', nombre: 'Golosinas', ...meta }] })
    const r = await aplicarPull(db, {
      categorias: [
        { id: 'cat-2', nombre: 'golosinas', ...meta },
        { id: 'cat-3', nombre: 'Bebidas', ...meta },
      ],
    })
    expect(r.aplicadas).toBe(1)
    expect(r.errores).toEqual([expect.objectContaining({ tabla: 'categorias', id: 'cat-2' })])
    expect(sqlite.prepare('select count(*) n from categorias').get()).toEqual({ n: 2 })
  })

  it('un usuario sin PIN llega pero no puede entrar a la caja', async () => {
    const { db, sqlite } = await setupConAdmin()
    const meta = {
      created_at: T0.toISOString(),
      updated_at: T0.toISOString(),
      deleted_at: null,
      version: 1,
    }
    await aplicarPull(db, {
      perfiles: [
        { id: 'p-duenio', nombre: 'Dueña', rol: 'duenio', pin_hash: null, activo: true, ...meta },
      ],
    })
    expect(sqlite.prepare("select pin_hash from perfiles where id = 'p-duenio'").get()).toEqual({
      pin_hash: '!',
    })
    const { perfilesActivos } = await import('../db/repos/login')
    const sede = (sqlite.prepare('select id from sedes').get() as { id: string }).id
    expect((await perfilesActivos(db, sede)).map((p) => p.nombre)).not.toContain('Dueña')
  })
})
