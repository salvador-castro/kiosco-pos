import {
  agregarItem,
  aplicarDescuento,
  CARRITO_VACIO,
  CONFIG_BALANZA_DEFAULT,
  cambiarPrecio,
  gtinValido,
  newId,
  type Carrito,
  type ProductoInput,
} from '@kiosco/shared'
import { describe, expect, it } from 'vitest'
import { crearProducto } from './productos'
import { setupConAdmin } from './testing'
import { abrirTurno, efectivoEnCaja, turnoAbierto } from './turnos'
import { crearUsuario } from './usuarios'
import {
  anularVenta,
  auditarCarritoHuerfano,
  buscarParaVenta,
  descartarCarritoRecuperable,
  guardarCarrito,
  registrarItemQuitado,
  registrarVenta,
  registrarVentaCancelada,
  sugerenciasCaja,
  type ProductoEnCaja,
} from './ventas'

const T1 = new Date('2026-11-19T10:00:00.000Z')

const base: ProductoInput = {
  nombre: 'Alfajor',
  categoriaId: null,
  proveedorId: null,
  unidadVenta: 'unidad',
  costo: 50_000,
  margenBps: 6_000,
  precioVenta: 80_000,
  alicuotaIvaBps: 2100,
  stockMinimo: 0,
  controlaStock: true,
  activo: true,
  codigos: ['7790895000997'],
  stockInicial: 10_000,
}

async function caja() {
  const s = await setupConAdmin()
  const alfajorId = await crearProducto(s.db, s.actor, base)
  const quesoId = await crearProducto(s.db, s.actor, {
    ...base,
    nombre: 'Queso cremoso',
    unidadVenta: 'kg',
    precioVenta: 1_000_000,
    codigos: ['01234'],
    stockInicial: 5_000,
  })
  s.sqlite.prepare('delete from outbox').run()
  s.sqlite.prepare('delete from eventos_seguridad').run()
  const producto = async (codigo: string) => {
    const r = await buscarParaVenta(s.db, s.actor.sedeId, codigo, CONFIG_BALANZA_DEFAULT)
    if (r.tipo !== 'producto') throw new Error(r.tipo)
    return r.producto
  }
  return { ...s, alfajorId, quesoId, producto }
}

const agregar = (c: Carrito, p: ProductoEnCaja, cantidad: number) =>
  agregarItem(c, p, cantidad, newId).carrito

const eventos = (sqlite: Awaited<ReturnType<typeof caja>>['sqlite']) =>
  (
    sqlite
      .prepare(
        'select tipo, perfil_id, autorizado_por, detalle from eventos_seguridad order by rowid',
      )
      .all() as {
      tipo: string
      perfil_id: string
      autorizado_por: string | null
      detalle: string
    }[]
  ).map((e) => ({ ...e, detalle: JSON.parse(e.detalle) as Record<string, unknown> }))

describe('turno', () => {
  it('apertura mínima: número correlativo, una sola abierta, outbox', async () => {
    const { db, actor, contar } = await caja()
    expect(await turnoAbierto(db, actor.cajaId)).toBeNull()
    await abrirTurno(db, actor, { montoInicial: 500_000 }, T1)
    expect(await turnoAbierto(db, actor.cajaId)).toMatchObject({
      numero: 1,
      montoInicial: 500_000,
      abiertoPor: 'Diego',
    })
    await expect(abrirTurno(db, actor, { montoInicial: 0 })).rejects.toThrow(/Ya hay un turno/)
    expect(contar('outbox', "tabla = 'turnos'")).toBe(1)
  })
})

describe('buscarParaVenta', () => {
  it('código exacto, inactivo y no encontrado', async () => {
    const { db, actor } = await caja()
    expect(
      await buscarParaVenta(db, actor.sedeId, ' 7790895000997 ', CONFIG_BALANZA_DEFAULT),
    ).toMatchObject({
      tipo: 'producto',
      producto: { nombre: 'Alfajor', stock: 10_000 },
      cantidad: null,
    })
    expect(await buscarParaVenta(db, actor.sedeId, '999999', CONFIG_BALANZA_DEFAULT)).toEqual({
      tipo: 'no_encontrado',
    })
  })

  it('etiqueta de balanza (habilitada): PLU → producto por kg con el peso', async () => {
    const { db, actor } = await caja()
    let etiqueta = ''
    for (let d = 0; d <= 9; d++) if (gtinValido(`200123400750${d}`)) etiqueta = `200123400750${d}`
    const cfg = { ...CONFIG_BALANZA_DEFAULT, habilitada: true }
    expect(await buscarParaVenta(db, actor.sedeId, etiqueta, cfg)).toMatchObject({
      tipo: 'producto',
      producto: { nombre: 'Queso cremoso' },
      cantidad: 750,
    })
    // Disabled: it's just an unknown barcode.
    expect((await buscarParaVenta(db, actor.sedeId, etiqueta, CONFIG_BALANZA_DEFAULT)).tipo).toBe(
      'no_encontrado',
    )
  })

  it('sugerencias por palabras, solo activos', async () => {
    const { db, actor } = await caja()
    expect((await sugerenciasCaja(db, actor.sedeId, 'cremo que')).map((p) => p.nombre)).toEqual([
      'Queso cremoso',
    ])
    expect(await sugerenciasCaja(db, actor.sedeId, '  ')).toEqual([])
  })
})

describe('registrarVenta', () => {
  it('sin turno abierto no se puede cobrar', async () => {
    const { db, actor, producto } = await caja()
    const c = agregar(CARRITO_VACIO, await producto('7790895000997'), 1000)
    await expect(
      registrarVenta(db, actor, {
        carrito: c,
        pagos: [{ medio: 'efectivo', monto: 80_000 }],
        politicaStock: 'avisar',
      }),
    ).rejects.toThrow(/turno abierto/)
  })

  it('guarda venta, ítems, pagos, stock, auditoría F6/F9 y outbox en un batch', async () => {
    const { db, sqlite, pins, actor, alfajorId, quesoId, producto, contar } = await caja()
    await abrirTurno(db, actor, { montoInicial: 0 })
    const enc = await crearUsuario(db, pins, actor, {
      nombre: 'Enc',
      rol: 'encargado',
      sedes: [actor.sedeId],
      pin: '730194',
      pinConfirmacion: '730194',
    })
    sqlite.prepare('delete from eventos_seguridad').run()
    sqlite.prepare('delete from outbox').run()
    let c = agregar(CARRITO_VACIO, await producto('7790895000997'), 2000) // 2 × $800
    c = agregar(c, await producto('01234'), 500) // 0,5 kg × $10.000
    const queso = c.items[1]?.id ?? ''
    c = cambiarPrecio(c, queso, 900_000, enc.id) // F9 → $4.500
    c = aplicarDescuento(c, { tipo: 'porcentaje', valor: 1000, autorizadoPor: null }) // 10%
    await guardarCarrito(db, actor, c)

    const r = await registrarVenta(
      db,
      actor,
      {
        carrito: c,
        pagos: [
          { medio: 'debito', monto: 300_000 },
          { medio: 'efectivo', monto: 500_000 },
        ],
        politicaStock: 'avisar',
      },
      T1,
    )
    // subtotal 160.000 + 450.000 = 610.000; −10% = 549.000; vuelto 251.000
    expect(r).toMatchObject({ numero: 1, total: 549_000, vuelto: 251_000 })
    expect(
      sqlite.prepare('select subtotal, descuento, total, estado_fiscal from ventas').get(),
    ).toEqual({
      subtotal: 610_000,
      descuento: 61_000,
      total: 549_000,
      estado_fiscal: 'no_fiscal',
    })
    expect(
      sqlite.prepare('select medio, monto, vuelto from venta_pagos order by rowid').all(),
    ).toEqual([
      { medio: 'debito', monto: 300_000, vuelto: 0 },
      { medio: 'efectivo', monto: 249_000, vuelto: 251_000 },
    ])
    const stock = (id: string) =>
      (
        sqlite.prepare('select stock from stock_actual where producto_id = ?').get(id) as {
          stock: number
        }
      ).stock
    expect([stock(alfajorId), stock(quesoId)]).toEqual([8_000, 4_500])

    expect(eventos(sqlite).map((e) => [e.tipo, e.autorizado_por])).toEqual([
      ['precio_modificado', enc.id],
      ['descuento_aplicado', null],
    ])
    expect(eventos(sqlite)[0]?.detalle).toMatchObject({
      precio_original: 1_000_000,
      precio_unitario: 900_000,
    })
    expect(contar('carrito_actual')).toBe(0)
    const tablas = (
      sqlite.prepare('select tabla, count(*) n from outbox group by tabla').all() as {
        tabla: string
        n: number
      }[]
    ).map((o) => `${o.tabla}:${o.n}`)
    expect(tablas.sort()).toEqual([
      'eventos_seguridad:2',
      'movimientos_stock:2',
      'venta_items:2',
      'venta_pagos:2',
      'ventas:1',
    ])

    // The next sale gets the next number.
    const r2 = await registrarVenta(db, actor, {
      carrito: agregar(CARRITO_VACIO, await producto('7790895000997'), 1000),
      pagos: [{ medio: 'efectivo', monto: 80_000 }],
      politicaStock: 'avisar',
    })
    expect(r2.numero).toBe(2)
  })

  it('pagos insuficientes o política "bloquear" sin stock: no escribe nada', async () => {
    const { db, actor, producto, contar } = await caja()
    await abrirTurno(db, actor, { montoInicial: 0 })
    const c = agregar(CARRITO_VACIO, await producto('7790895000997'), 11_000) // stock 10
    await expect(
      registrarVenta(db, actor, {
        carrito: c,
        pagos: [{ medio: 'efectivo', monto: 100 }],
        politicaStock: 'avisar',
      }),
    ).rejects.toThrow(/Falta cubrir/)
    await expect(
      registrarVenta(db, actor, {
        carrito: c,
        pagos: [{ medio: 'efectivo', monto: 880_000 }],
        politicaStock: 'bloquear',
      }),
    ).rejects.toThrow(/stock suficiente de Alfajor/)
    expect(contar('ventas')).toBe(0)
    // "avisar" lets it go negative.
    await registrarVenta(db, actor, {
      carrito: c,
      pagos: [{ medio: 'efectivo', monto: 880_000 }],
      politicaStock: 'avisar',
    })
    expect(contar('ventas')).toBe(1)
  })
})

describe('auditoría y snapshot del carrito', () => {
  it('F8 y Esc quedan auditados con el detalle', async () => {
    const { db, sqlite, actor, producto } = await caja()
    const c = agregar(CARRITO_VACIO, await producto('7790895000997'), 3000)
    const item = c.items[0]
    if (!item) throw new Error('sin ítem')
    await registrarItemQuitado(db, actor, item)
    await guardarCarrito(db, actor, c)
    await registrarVentaCancelada(db, actor, c, 'cancelada')
    expect(eventos(sqlite).map((e) => [e.tipo, e.detalle.monto ?? e.detalle.total])).toEqual([
      ['item_quitado', 240_000],
      ['venta_cancelada', 240_000],
    ])
    expect(eventos(sqlite)[1]?.detalle).toMatchObject({ motivo: 'cancelada', lineas: 1 })
    expect(sqlite.prepare('select count(*) n from carrito_actual').get()).toEqual({ n: 0 })
  })

  it('cierre inesperado: se audita una sola vez al iniciar y se puede recuperar o descartar', async () => {
    const { db, sqlite, actor, producto, contar } = await caja()
    const c = agregar(CARRITO_VACIO, await producto('7790895000997'), 2000)
    await guardarCarrito(db, actor, c, T1)

    // "Restart": orphan snapshot found.
    const r = await auditarCarritoHuerfano(db, actor)
    expect(r).toMatchObject({ perfilId: actor.perfilId, carrito: c })
    expect(eventos(sqlite)).toEqual([
      expect.objectContaining({
        tipo: 'venta_cancelada',
        perfil_id: actor.perfilId,
        detalle: expect.objectContaining({ motivo: 'cierre inesperado', total: 160_000 }),
      }),
    ])
    // Another restart before deciding: not audited twice.
    await auditarCarritoHuerfano(db, actor)
    expect(contar('eventos_seguridad')).toBe(1)

    await descartarCarritoRecuperable(db, actor.cajaId)
    expect(await auditarCarritoHuerfano(db, actor)).toBeNull()
  })

  it('carrito vacío borra el snapshot; snapshots en serie con la venta', async () => {
    const { db, actor, producto, contar } = await caja()
    await abrirTurno(db, actor, { montoInicial: 0 })
    const c = agregar(CARRITO_VACIO, await producto('7790895000997'), 1000)
    // Fire the snapshot write and the sale without awaiting the first: the snapshot must
    // not survive the sale.
    const g = guardarCarrito(db, actor, c)
    const v = registrarVenta(db, actor, {
      carrito: c,
      pagos: [{ medio: 'efectivo', monto: 80_000 }],
      politicaStock: 'avisar',
    })
    await Promise.all([g, v])
    expect(contar('carrito_actual')).toBe(0)

    await guardarCarrito(db, actor, c)
    await guardarCarrito(db, actor, CARRITO_VACIO)
    expect(contar('carrito_actual')).toBe(0)
  })
})

describe('anularVenta', () => {
  async function conVenta() {
    const s = await caja()
    await abrirTurno(s.db, s.actor, { montoInicial: 0 }, T1)
    const enc = await crearUsuario(s.db, s.pins, s.actor, {
      nombre: 'Enc',
      rol: 'encargado',
      sedes: [s.actor.sedeId],
      pin: '730194',
      pinConfirmacion: '730194',
    })
    const cajero = await crearUsuario(s.db, s.pins, s.actor, {
      nombre: 'Caj',
      rol: 'cajero',
      sedes: [s.actor.sedeId],
      pin: '550022',
      pinConfirmacion: '550022',
    })
    const c = agregar(CARRITO_VACIO, await s.producto('7790895000997'), 2000) // 2 × $800
    const venta = await registrarVenta(
      s.db,
      s.actor,
      { carrito: c, pagos: [{ medio: 'efectivo', monto: 160_000 }], politicaStock: 'avisar' },
      T1,
    )
    return { ...s, enc, cajero, venta }
  }

  it('anula: devuelve stock, baja el efectivo esperado, audita y encola', async () => {
    const { db, sqlite, actor, enc, venta, alfajorId } = await conVenta()
    const turno = await turnoAbierto(db, actor.cajaId)
    if (!turno) throw new Error('sin turno')
    expect(await efectivoEnCaja(db, turno.id)).toBe(160_000)
    const stock = () =>
      (
        sqlite.prepare('select stock from stock_actual where producto_id = ?').get(alfajorId) as {
          stock: number
        }
      ).stock
    expect(stock()).toBe(8_000)
    sqlite.prepare('delete from outbox').run()
    sqlite.prepare('delete from eventos_seguridad').run()

    const r = await anularVenta(db, actor, {
      ventaId: venta.id,
      motivo: 'Se equivocó el cliente',
      autorizadoPor: enc.id,
    })
    expect(r).toMatchObject({ numero: venta.numero, total: 160_000 })
    expect(sqlite.prepare('select estado from ventas where id = ?').get(venta.id)).toEqual({
      estado: 'anulada',
    })
    expect(stock()).toBe(10_000) // back to the initial stock
    expect(await efectivoEnCaja(db, turno.id)).toBe(0) // the sale's cash no longer counts
    const ev = eventos(sqlite)
    expect(ev.map((e) => [e.tipo, e.autorizado_por])).toEqual([['venta_anulada', enc.id]])
    expect(ev[0]?.detalle).toMatchObject({ numero: venta.numero, total: 160_000 })
    const tablas = (
      sqlite.prepare('select tabla, count(*) n from outbox group by tabla').all() as {
        tabla: string
        n: number
      }[]
    ).map((o) => `${o.tabla}:${o.n}`)
    expect(tablas.sort()).toEqual(['eventos_seguridad:1', 'movimientos_stock:1', 'ventas:1'])
  })

  it('exige PIN de alguien que pueda anular, motivo, y no deja anular dos veces', async () => {
    const { db, actor, cajero, enc, venta } = await conVenta()
    await expect(
      anularVenta(db, actor, { ventaId: venta.id, motivo: 'x', autorizadoPor: enc.id }),
    ).rejects.toThrow(/motivo/)
    await expect(
      anularVenta(db, actor, { ventaId: venta.id, motivo: 'devolución', autorizadoPor: cajero.id }),
    ).rejects.toThrow(/no puede anular/)
    await anularVenta(db, actor, {
      ventaId: venta.id,
      motivo: 'devolución',
      autorizadoPor: enc.id,
    })
    await expect(
      anularVenta(db, actor, { ventaId: venta.id, motivo: 'devolución', autorizadoPor: enc.id }),
    ).rejects.toThrow(/ya estaba anulada/)
  })
})
