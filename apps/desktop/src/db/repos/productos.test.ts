import type { ProductoInput } from '@kiosco/shared'
import { describe, expect, it } from 'vitest'
import {
  actualizarCategoria,
  actualizarProveedor,
  borrarCategoria,
  crearCategoria,
  crearProveedor,
  listarCategorias,
  listarProveedores,
} from './catalogo'
import {
  actualizarProducto,
  buscarPorCodigo,
  crearProducto,
  listarProductos,
  obtenerProducto,
  setProductoActivo,
} from './productos'
import { setupConAdmin } from './testing'
import { crearUsuario } from './usuarios'

const T0 = new Date('2026-11-19T09:00:00.000Z')
const T1 = new Date('2026-11-19T10:00:00.000Z')

const producto = (extra: Partial<ProductoInput> = {}): ProductoInput => ({
  nombre: 'Alfajor Triple Chocolate',
  categoriaId: null,
  proveedorId: null,
  unidadVenta: 'unidad',
  costo: 50_000,
  margenBps: 6_000,
  precioVenta: 80_000,
  alicuotaIvaBps: 2100,
  stockMinimo: 5_000,
  controlaStock: true,
  activo: true,
  codigos: ['7790895000997'],
  stockInicial: null,
  ...extra,
})

describe('categorías y proveedores', () => {
  it('alta, edición, nombre único (sin distinguir mayúsculas) y outbox', async () => {
    const { db, actor, contar } = await setupConAdmin()
    const id = await crearCategoria(db, actor, { nombre: 'Golosinas' })
    await expect(crearCategoria(db, actor, { nombre: ' golosinas ' })).rejects.toThrow(/Ya existe/)
    await actualizarCategoria(db, actor, id, { nombre: 'Golosinas y chocolates' }, T1)
    const [c] = await listarCategorias(db)
    expect(c).toMatchObject({ nombre: 'Golosinas y chocolates', version: 2, productos: 0 })
    expect(contar('outbox', "tabla = 'categorias'")).toBe(2)

    const prov = await crearProveedor(db, actor, {
      nombre: 'Arcor',
      cuit: '30-71234567-1',
      telefono: '',
      email: '',
      notas: '',
    })
    await actualizarProveedor(db, actor, prov, {
      nombre: 'Arcor SAIC',
      cuit: '',
      telefono: '11 5555-5555',
      email: 'ventas@arcor.example',
      notas: '',
    })
    expect(await listarProveedores(db)).toEqual([
      expect.objectContaining({ nombre: 'Arcor SAIC', cuit: null, telefono: '11 5555-5555' }),
    ])
  })

  it('no se borra si la usan productos; sin uso, borrado lógico y se puede reutilizar el nombre', async () => {
    const { db, actor, contar } = await setupConAdmin()
    const cat = await crearCategoria(db, actor, { nombre: 'Bebidas' })
    const p = await crearProducto(db, actor, producto({ categoriaId: cat }))
    await expect(borrarCategoria(db, actor, cat)).rejects.toThrow(/la usan 1 producto/)

    await actualizarProducto(db, actor, p, producto({ categoriaId: null }))
    await borrarCategoria(db, actor, cat)
    expect(await listarCategorias(db)).toEqual([])
    expect(contar('categorias', 'deleted_at is not null')).toBe(1)
    await expect(crearCategoria(db, actor, { nombre: 'Bebidas' })).resolves.toBeTruthy()
  })

  it('un cajero no puede tocar el catálogo', async () => {
    const { db, pins, actor } = await setupConAdmin()
    const caj = await crearUsuario(db, pins, actor, {
      nombre: 'Ana',
      rol: 'cajero',
      sedes: [actor.sedeId],
      pin: '4826',
      pinConfirmacion: '4826',
    })
    const actorCaj = { ...actor, perfilId: caj.id }
    await expect(crearCategoria(db, actorCaj, { nombre: 'X' })).rejects.toThrow(/permiso/)
    await expect(crearProducto(db, actorCaj, producto())).rejects.toThrow(/permiso/)
  })
})

describe('productos', () => {
  it('alta con códigos, historial de precios, stock inicial y outbox en un batch', async () => {
    const { db, sqlite, actor, contar } = await setupConAdmin()
    const id = await crearProducto(
      db,
      actor,
      producto({ codigos: ['7790895000997', '1234'], stockInicial: 24_000 }),
    )
    const p = await obtenerProducto(db, id, actor.sedeId)
    expect(p).toMatchObject({
      precioVenta: 80_000,
      codigos: ['7790895000997', '1234'],
      stock: 24_000,
    })
    expect(
      sqlite.prepare('select tipo, cantidad, motivo, perfil_id from movimientos_stock').get(),
    ).toEqual({
      tipo: 'ajuste',
      cantidad: 24_000,
      motivo: 'stock inicial',
      perfil_id: actor.perfilId,
    })
    expect(
      sqlite.prepare('select precio_anterior, precio_nuevo, motivo from historial_precios').get(),
    ).toEqual({ precio_anterior: null, precio_nuevo: 80_000, motivo: 'alta' })
    const tablas = (sqlite.prepare('select tabla from outbox').all() as { tabla: string }[]).map(
      (o) => o.tabla,
    )
    expect(tablas.sort()).toEqual([
      'historial_precios',
      'movimientos_stock',
      'producto_codigos',
      'producto_codigos',
      'productos',
    ])
    expect(contar('movimientos_stock')).toBe(1)
  })

  it('sin stock inicial no crea movimiento', async () => {
    const { db, actor, contar } = await setupConAdmin()
    await crearProducto(db, actor, producto({ stockInicial: 0 }))
    expect(contar('movimientos_stock')).toBe(0)
  })

  it('código repetido: error que nombra al producto que lo usa, sin escribir nada', async () => {
    const { db, actor, contar } = await setupConAdmin()
    await crearProducto(db, actor, producto())
    await expect(
      crearProducto(db, actor, producto({ nombre: 'Otro', codigos: ['7790895000997'] })),
    ).rejects.toThrow(/7790895000997 ya lo usa "Alfajor Triple Chocolate"/)
    expect(contar('productos')).toBe(1)
  })

  it('edición: códigos quitados (borrado lógico) y agregados, historial solo si cambia precio/costo', async () => {
    const { db, sqlite, actor, contar } = await setupConAdmin()
    const id = await crearProducto(db, actor, producto({ codigos: ['1111', '2222'] }), T0)

    await actualizarProducto(
      db,
      actor,
      id,
      producto({ nombre: 'Alfajor triple', codigos: ['2222', '3333'] }),
      T1,
    )
    expect(await obtenerProducto(db, id, actor.sedeId)).toMatchObject({
      nombre: 'Alfajor triple',
      codigos: ['2222', '3333'],
      version: 2,
    })
    expect(contar('producto_codigos', "codigo = '1111' and deleted_at is not null")).toBe(1)
    expect(contar('historial_precios')).toBe(1)
    // A removed code is free again.
    await expect(
      crearProducto(db, actor, producto({ nombre: 'Otro', codigos: ['1111'] })),
    ).resolves.toBeTruthy()

    await actualizarProducto(
      db,
      actor,
      id,
      producto({ codigos: ['2222', '3333'], precioVenta: 90_000 }),
      T1,
    )
    expect(
      sqlite
        .prepare(
          'select precio_anterior, precio_nuevo, motivo from historial_precios order by rowid desc',
        )
        .get(),
    ).toEqual({ precio_anterior: 80_000, precio_nuevo: 90_000, motivo: 'edición' })
  })

  it('listado: búsqueda por palabras en cualquier orden o por prefijo de código, filtros y paginado', async () => {
    const { db, actor } = await setupConAdmin()
    const cat = await crearCategoria(db, actor, { nombre: 'Golosinas' })
    await crearProducto(db, actor, producto({ categoriaId: cat, stockInicial: 3_000 }))
    await crearProducto(
      db,
      actor,
      producto({ nombre: 'Coca Cola 500 ml', codigos: ['7790895000010'] }),
    )
    const fanta = await crearProducto(db, actor, producto({ nombre: 'Fanta 50% off', codigos: [] }))
    await setProductoActivo(db, actor, fanta, false)

    const nombres = async (f: Parameters<typeof listarProductos>[2]) =>
      (await listarProductos(db, actor.sedeId, f)).filas.map((p) => p.nombre)

    expect(await nombres({ busqueda: 'chocolate alfajor' })).toEqual(['Alfajor Triple Chocolate'])
    expect(await nombres({ busqueda: '779089500001' })).toEqual(['Coca Cola 500 ml'])
    expect(await nombres({ busqueda: '7790895' })).toHaveLength(2)
    expect(await nombres({ busqueda: '50%', estado: 'todos' })).toEqual(['Fanta 50% off'])
    expect(await nombres({ categoriaId: cat })).toEqual(['Alfajor Triple Chocolate'])
    expect(await nombres({ estado: 'inactivos' })).toEqual(['Fanta 50% off'])

    const pagina = await listarProductos(db, actor.sedeId, { limite: 1, desde: 1 })
    expect(pagina.total).toBe(2)
    expect(pagina.filas.map((p) => p.nombre)).toEqual(['Coca Cola 500 ml'])

    const [alfajor] = (await listarProductos(db, actor.sedeId, { busqueda: 'alfajor' })).filas
    expect(alfajor).toMatchObject({
      categoria: 'Golosinas',
      codigos: '7790895000997',
      stock: 3_000,
    })
  })

  it('buscarPorCodigo encuentra solo códigos vivos', async () => {
    const { db, actor } = await setupConAdmin()
    const id = await crearProducto(db, actor, producto({ codigos: ['1111'] }))
    expect(await buscarPorCodigo(db, ' 1111 ')).toBe(id)
    await actualizarProducto(db, actor, id, producto({ codigos: [] }))
    expect(await buscarPorCodigo(db, '1111')).toBeNull()
  })
})
