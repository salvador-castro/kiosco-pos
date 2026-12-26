import { and, eq, isNull } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { crearDbPrueba } from '../../../db/testing'
import {
  categorias,
  comercios,
  eventosPanel,
  historialPrecios,
  movimientosStock,
  perfiles,
  productoCodigos,
  productos,
  sedes,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import { procesarPull } from '../sync/pull'
import { csvProductos } from '@kiosco/shared'
import {
  contarProductosPanel,
  exportarProductos,
  importarProductos,
  listarProductosPanel,
} from './productos'
import { crearProducto, detalleProducto, editarProducto } from './producto'
import { crearTaxonomia, eliminarTaxonomia, renombrarTaxonomia } from './taxonomia'

let db: DbLike
let actor: { comercioId: string; perfilId: string }
let otro: { comercioId: string; perfilId: string }
let sedeId = ''

const CSV = [
  'Nombre;Código;Rubro;Precio;Stock inicial',
  'Café chico;6;Cafetería;1800;',
  'Coca 500;7790895000997;Bebidas;2400;12',
  'Sin precio;7;Bebidas;;',
].join('\n')

beforeAll(async () => {
  ;({ db } = await crearDbPrueba())
  const cs = await db
    .insert(comercios)
    .values([{ razonSocial: 'Uno' }, { razonSocial: 'Dos' }])
    .returning({ id: comercios.id })
  const ps = await db
    .insert(perfiles)
    .values([
      { comercioId: cs[0]!.id, nombre: 'Admin', rol: 'admin', email: 'a@uno.com' },
      { comercioId: cs[1]!.id, nombre: 'Otro', rol: 'admin', email: 'a@dos.com' },
    ])
    .returning({ id: perfiles.id })
  actor = { comercioId: cs[0]!.id, perfilId: ps[0]!.id }
  otro = { comercioId: cs[1]!.id, perfilId: ps[1]!.id }
  const [s] = await db
    .insert(sedes)
    .values({ comercioId: actor.comercioId, nombre: 'Campus', codigo: 'CAM' })
    .returning({ id: sedes.id })
  sedeId = s!.id
})

describe('importación de productos desde el panel', () => {
  it('la vista previa no escribe nada y avisa los errores', async () => {
    const r = await importarProductos(db, actor, { csv: CSV, sedeId, confirmar: false })
    expect(r).toMatchObject({
      validas: 2,
      creados: 0,
      categoriasNuevas: ['Cafetería', 'Bebidas'],
      errores: [{ linea: 4, nombre: 'Sin precio', errores: ['Falta el precio'] }],
    })
    expect(await db.select().from(productos)).toEqual([])
  })

  it('confirmada crea productos, códigos, rubros, historial y stock inicial', async () => {
    const r = await importarProductos(db, actor, { csv: CSV, sedeId, confirmar: true })
    expect(r.creados).toBe(2)
    const lista = await listarProductosPanel(db, actor.comercioId)
    expect(lista.map((p) => [p.nombre, p.codigos, p.categoria, p.precioVenta])).toEqual([
      ['Café chico', ['6'], 'Cafetería', 180000],
      ['Coca 500', ['7790895000997'], 'Bebidas', 240000],
    ])
    expect(await db.select().from(categorias)).toHaveLength(2)
    expect(await db.select().from(historialPrecios)).toHaveLength(2)
    const movs = await db.select().from(movimientosStock)
    expect(movs).toMatchObject([{ sedeId, cantidad: 12000, tipo: 'ajuste', cajaId: null }])
    const [ev] = await db
      .select()
      .from(eventosPanel)
      .where(eq(eventosPanel.tipo, 'productos_importados'))
    expect(ev?.detalle).toMatchObject({ cantidad: 2 })
    // Búsqueda por código corto y por nombre.
    expect((await listarProductosPanel(db, actor.comercioId, '6')).map((p) => p.nombre)).toEqual([
      'Café chico',
    ])
    expect((await listarProductosPanel(db, actor.comercioId, 'coca')).length).toBe(1)
    // Conteo y paginación: 2 productos, páginas de 1 en 1.
    expect(await contarProductosPanel(db, actor.comercioId)).toBe(2)
    expect(await contarProductosPanel(db, actor.comercioId, 'coca')).toBe(1)
    const p0 = await listarProductosPanel(db, actor.comercioId, '', { pagina: 0, porPagina: 1 })
    const p1 = await listarProductosPanel(db, actor.comercioId, '', { pagina: 1, porPagina: 1 })
    expect(p0.map((p) => p.nombre)).toEqual(['Café chico'])
    expect(p1.map((p) => p.nombre)).toEqual(['Coca 500'])
  })

  it('importar dos veces no duplica: nombre y código ya usados son errores', async () => {
    const r = await importarProductos(db, actor, {
      csv: 'nombre;codigo;precio\nCafé chico;99;10\nOtro;6;10\n',
      sedeId: null,
      confirmar: true,
    })
    expect(r.creados).toBe(0)
    expect(r.errores).toEqual([
      { linea: 2, nombre: 'Café chico', errores: ['Ya existe un producto con ese nombre'] },
      { linea: 3, nombre: 'Otro', errores: ['El código 6 ya es de "Café chico"'] },
    ])
  })

  it('otro comercio no ve ni choca con estos productos, ni puede usar esta sede', async () => {
    expect(await listarProductosPanel(db, otro.comercioId)).toEqual([])
    const r = await importarProductos(db, otro, {
      csv: 'nombre;codigo;precio\nCafé chico;6;10\n',
      sedeId: null,
      confirmar: true,
    })
    expect(r.creados).toBe(1)
    await expect(
      importarProductos(db, otro, { csv: CSV, sedeId, confirmar: false }),
    ).rejects.toMatchObject({ status: 404 })
  })

  it('lo importado baja a las cajas en el pull', async () => {
    const r = await procesarPull(
      db,
      { dispositivoId: 'x', comercioId: actor.comercioId, sedeId, cajaId: sedeId },
      null,
    )
    expect(r.cambios.productos?.map((p) => p.nombre)).toEqual(
      expect.arrayContaining(['Café chico', 'Coca 500']),
    )
    expect(r.cambios.producto_codigos).toHaveLength(2)
    expect(r.cambios.movimientos_stock).toHaveLength(1)
    const codigos = await db
      .select()
      .from(productoCodigos)
      .where(and(eq(productoCodigos.comercioId, actor.comercioId)))
    expect(codigos).toHaveLength(2)
  })

  it('la exportación trae todo el catálogo y se puede volver a importar (sin duplicar)', async () => {
    const exportados = await exportarProductos(db, actor.comercioId)
    expect(exportados.length).toBeGreaterThan(0)
    expect(exportados.every((p) => p.nombre && p.precioVenta >= 0)).toBe(true)
    const ajenos = (await exportarProductos(db, otro.comercioId)).map((p) => p.nombre).sort()
    expect(ajenos).toEqual(
      (await listarProductosPanel(db, otro.comercioId)).map((p) => p.nombre).sort(),
    )
    const r = await importarProductos(db, actor, {
      csv: csvProductos(exportados),
      sedeId,
      confirmar: false,
    })
    // Every row is read fine; all already exist, so none would be created.
    expect(r.errorArchivo).toBeNull()
    expect(r.validas).toBe(0)
    expect(r.errores).toHaveLength(exportados.length)
  })
})

describe('crear un producto a mano', () => {
  it('crea producto con códigos, historial y evento; rechaza nombre y código repetidos', async () => {
    const nuevo = {
      nombre: 'Agua 500',
      codigos: ['7791234000001', '  7791234000001  ', 'AG500'],
      unidadVenta: 'unidad' as const,
      categoriaId: null,
      proveedorId: null,
      costo: 50_000,
      margenBps: null,
      precioVenta: 90_000,
      alicuotaIvaBps: 2100,
      stockMinimo: 0,
      controlaStock: true,
      activo: true,
      sedes: [],
    }
    const { id } = await crearProducto(db, actor, nuevo)
    const codigos = await db
      .select({ codigo: productoCodigos.codigo })
      .from(productoCodigos)
      .where(eq(productoCodigos.productoId, id))
    // Duplicate code in the input is collapsed.
    expect(codigos.map((c) => c.codigo).sort()).toEqual(['7791234000001', 'AG500'])
    const hist = await db.select().from(historialPrecios).where(eq(historialPrecios.productoId, id))
    expect(hist).toMatchObject([{ costoAnterior: 0, costoNuevo: 50_000, precioNuevo: 90_000 }])
    const [ev] = await db
      .select()
      .from(eventosPanel)
      .where(eq(eventosPanel.tipo, 'producto_creado'))
    expect(ev?.detalle).toMatchObject({ productoId: id, nombre: 'Agua 500' })

    // Same name (case-insensitive) is rejected.
    await expect(
      crearProducto(db, actor, { ...nuevo, nombre: 'agua 500', codigos: [] }),
    ).rejects.toMatchObject({ status: 409 })
    // A code already in use is rejected.
    await expect(
      crearProducto(db, actor, { ...nuevo, nombre: 'Otra', codigos: ['AG500'] }),
    ).rejects.toMatchObject({ status: 409 })
    // Another comercio can reuse the same name and code.
    await expect(crearProducto(db, otro, nuevo)).resolves.toMatchObject({ id: expect.any(String) })
  })
})

describe('editar un producto (incluye códigos)', () => {
  const base = {
    categoriaId: null,
    proveedorId: null,
    costo: 50_000,
    margenBps: null,
    alicuotaIvaBps: 2100,
    stockMinimo: 0,
    controlaStock: true,
    activo: true,
    sedes: [],
  }

  it('agrega y quita códigos; rechaza uno ya usado por otro producto', async () => {
    const { id } = await crearProducto(db, actor, {
      ...base,
      nombre: 'Editable',
      codigos: ['111', '222'],
      unidadVenta: 'unidad',
      precioVenta: 90_000,
    })
    const otroProd = await crearProducto(db, actor, {
      ...base,
      nombre: 'Vecino',
      codigos: ['999'],
      unidadVenta: 'unidad',
      precioVenta: 80_000,
    })

    // Quita 222, agrega 333, mantiene 111.
    await editarProducto(db, actor, id, {
      ...base,
      nombre: 'Editable',
      codigos: ['111', '333'],
      precioVenta: 90_000,
    })
    const det = await detalleProducto(db, actor.comercioId, id)
    expect(det.producto.codigos.sort()).toEqual(['111', '333'])
    const vivos = await db
      .select({ codigo: productoCodigos.codigo })
      .from(productoCodigos)
      .where(and(eq(productoCodigos.productoId, id), isNull(productoCodigos.deletedAt)))
    expect(vivos.map((v) => v.codigo).sort()).toEqual(['111', '333'])

    // Usar el código del vecino falla.
    await expect(
      editarProducto(db, actor, id, {
        ...base,
        nombre: 'Editable',
        codigos: ['111', '999'],
        precioVenta: 90_000,
      }),
    ).rejects.toMatchObject({ status: 409 })
    expect(otroProd.id).toEqual(expect.any(String))
  })
})

describe('categorías y proveedores (taxonomía)', () => {
  it('crea, renombra, rechaza duplicados y elimina desvinculando productos', async () => {
    const { id } = await crearTaxonomia(db, 'categoria', actor, 'Golosinas')
    await expect(crearTaxonomia(db, 'categoria', actor, 'golosinas')).rejects.toMatchObject({
      status: 409,
    })
    await renombrarTaxonomia(db, 'categoria', actor, id, 'Golosinas y chicles')
    expect((await db.select().from(categorias).where(eq(categorias.id, id)))[0]!.nombre).toBe(
      'Golosinas y chicles',
    )

    const prod = await crearProducto(db, actor, {
      nombre: 'Chicle menta',
      codigos: [],
      unidadVenta: 'unidad',
      categoriaId: id,
      proveedorId: null,
      costo: 10_000,
      margenBps: null,
      precioVenta: 20_000,
      alicuotaIvaBps: 2100,
      stockMinimo: 0,
      controlaStock: true,
      activo: true,
      sedes: [],
    })
    await eliminarTaxonomia(db, 'categoria', actor, id)
    // The category is gone and the product no longer points at it.
    expect(
      (await db.select().from(categorias).where(eq(categorias.id, id)))[0]!.deletedAt,
    ).not.toBeNull()
    expect(
      (await db.select().from(productos).where(eq(productos.id, prod.id)))[0]!.categoriaId,
    ).toBeNull()
  })

  it('no toca taxonomía de otro comercio', async () => {
    const { id } = await crearTaxonomia(db, 'proveedor', actor, 'Distribuidora X')
    await expect(renombrarTaxonomia(db, 'proveedor', otro, id, 'Y')).rejects.toMatchObject({
      status: 404,
    })
  })
})
