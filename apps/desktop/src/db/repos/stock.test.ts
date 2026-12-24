import { newId, type ProductoInput } from '@kiosco/shared'
import { describe, expect, it } from 'vitest'
import { envioItems, envios } from '../schema'
import { crearProducto, listarProductos } from './productos'
import { enviosPendientes, historialStock, recibirEnvio, registrarAjusteStock } from './stock'
import { setupConAdmin } from './testing'
import { crearUsuario } from './usuarios'

const ALFAJOR: ProductoInput = {
  nombre: 'Alfajor',
  categoriaId: null,
  proveedorId: null,
  unidadVenta: 'unidad',
  costo: 50_000,
  margenBps: null,
  precioVenta: 100_000,
  alicuotaIvaBps: 2100,
  stockMinimo: 5_000,
  controlaStock: true,
  activo: true,
  codigos: ['7790895000997'],
  stockInicial: 10_000,
}

async function conProducto() {
  const s = await setupConAdmin()
  const productoId = await crearProducto(s.db, s.actor, ALFAJOR)
  const coca = await crearProducto(s.db, s.actor, {
    ...ALFAJOR,
    nombre: 'Coca',
    codigos: ['7790895000998'],
    stockInicial: 0,
  })
  s.sqlite.prepare('delete from outbox').run()
  return { ...s, productoId, coca }
}

/** An envío as it comes down from the panel (the pull writes it, without outbox). */
async function envioDelPanel(
  s: Awaited<ReturnType<typeof conProducto>>,
  items: [string, number][],
  sedeId = s.actor.sedeId,
) {
  const id = newId()
  await s.db.insert(envios).values({ id, sedeId, numero: 7, perfilId: s.actor.perfilId })
  await s.db.insert(envioItems).values(
    items.map(([productoId, cantidad]) => ({
      id: newId(),
      sedeId,
      envioId: id,
      productoId,
      cantidad,
    })),
  )
  return id
}

describe('ajustes y mermas', () => {
  it('un ajuste suma o resta, una merma resta, y quedan en el historial con el motivo', async () => {
    const { db, actor, productoId, contar } = await conProducto()
    await registrarAjusteStock(db, actor, {
      tipo: 'ajuste',
      productoId,
      cantidad: -2_000,
      motivo: 'conteo',
    })
    await registrarAjusteStock(db, actor, {
      tipo: 'merma',
      productoId,
      cantidad: 1_000,
      motivo: 'vencido',
    })
    const h = await historialStock(db, productoId, actor.sedeId)
    expect(h.stock).toBe(7_000)
    expect(h.movimientos.map((m) => [m.tipo, m.cantidad, m.motivo])).toEqual([
      ['merma', -1_000, 'vencido'],
      ['ajuste', -2_000, 'conteo'],
      ['ajuste', 10_000, 'stock inicial'],
    ])
    expect(h.movimientos[0]?.perfil).toBe('Diego')
    expect(contar('outbox', "tabla = 'movimientos_stock'")).toBe(2)
  })

  it('pide motivo y permiso', async () => {
    const { db, pins, actor, productoId } = await conProducto()
    await expect(
      registrarAjusteStock(db, actor, { tipo: 'merma', productoId, cantidad: 1_000, motivo: ' ' }),
    ).rejects.toThrow(/motivo/)
    const cajero = await crearUsuario(db, pins, actor, {
      nombre: 'Caja',
      rol: 'cajero',
      sedes: [actor.sedeId],
      pin: '730194',
      pinConfirmacion: '730194',
    })
    await expect(
      registrarAjusteStock(
        db,
        { ...actor, perfilId: cajero.id },
        { tipo: 'ajuste', productoId, cantidad: 1_000, motivo: 'x' },
      ),
    ).rejects.toThrow(/permiso/)
  })

  it('faltantes: los que controlan stock y están en el mínimo o debajo', async () => {
    const { db, actor, productoId } = await conProducto()
    const f = await listarProductos(db, actor.sedeId, { estado: 'faltantes' })
    expect(f.filas.map((p) => p.nombre)).toEqual(['Coca'])
    await registrarAjusteStock(db, actor, {
      tipo: 'merma',
      productoId,
      cantidad: 5_000,
      motivo: 'rotos',
    })
    const g = await listarProductos(db, actor.sedeId, { estado: 'faltantes' })
    expect(g.filas.map((p) => p.nombre)).toEqual(['Alfajor', 'Coca'])
    expect(g.total).toBe(2)
  })
})

describe('recepción de envíos', () => {
  it('recibir carga el stock contado, cierra el envío y sube la recepción antes que el stock', async () => {
    const s = await conProducto()
    const envioId = await envioDelPanel(s, [
      [s.productoId, 12_000],
      [s.coca, 6_000],
    ])
    const [p] = await enviosPendientes(s.db, s.actor.sedeId)
    expect(p?.items.map((i) => [i.nombre, i.cantidad])).toEqual([
      ['Alfajor', 12_000],
      ['Coca', 6_000],
    ])
    await expect(
      recibirEnvio(s.db, s.actor, {
        envioId,
        recibido: [{ productoId: s.coca, cantidad: 5_000 }],
        notas: null,
      }),
    ).rejects.toThrow(/anotá/)
    await recibirEnvio(s.db, s.actor, {
      envioId,
      recibido: [{ productoId: s.coca, cantidad: 5_000 }],
      notas: 'faltó una',
    })
    expect((await historialStock(s.db, s.productoId, s.actor.sedeId)).stock).toBe(22_000)
    expect((await historialStock(s.db, s.coca, s.actor.sedeId)).stock).toBe(5_000)
    expect(await enviosPendientes(s.db, s.actor.sedeId)).toEqual([])
    const tablas = s.sqlite.prepare('select tabla from outbox order by rowid').all() as {
      tabla: string
    }[]
    expect(tablas.map((t) => t.tabla)).toEqual([
      'recepciones',
      'movimientos_stock',
      'movimientos_stock',
    ])
    await expect(
      recibirEnvio(s.db, s.actor, { envioId, recibido: [], notas: null }),
    ).rejects.toThrow(/ya se recibió/)
  })

  it('no recibe envíos de otra sede ni productos que no vinieron', async () => {
    const s = await conProducto()
    const { sedeId } = await s.otraSede()
    const ajeno = await envioDelPanel(s, [[s.productoId, 1_000]], sedeId)
    await expect(
      recibirEnvio(s.db, s.actor, { envioId: ajeno, recibido: [], notas: null }),
    ).rejects.toThrow(/otra sede|esta sede/)
    const propio = await envioDelPanel(s, [[s.productoId, 1_000]])
    await expect(
      recibirEnvio(s.db, s.actor, {
        envioId: propio,
        recibido: [{ productoId: s.coca, cantidad: 1_000 }],
        notas: 'x',
      }),
    ).rejects.toThrow(/no está en el envío/)
  })
})
