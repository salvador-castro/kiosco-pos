import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { crearDbPrueba } from '../../../db/testing'
import { cajas, categorias, comercios, perfiles, productos, sedes } from '../db/schema'
import type { DbLike } from '../db/tipo'
import type { Dispositivo } from '../panel/vincular'
import { MAX_FILAS_PULL, procesarPull } from './pull'
import { procesarPush } from './push'

let db: DbLike
let cajaA: Dispositivo // Medrano, Caja 1
let cajaB: Dispositivo // Medrano, Caja 2
let cajaC: Dispositivo // Campus, Caja 1
let ajena: Dispositivo // another comercio
let admin = ''
let cajero = ''

const T0 = '2026-12-21T12:00:00.000Z'
const T1 = '2026-12-21T12:05:00.000Z'
const meta = (t = T0) => ({ created_at: T0, updated_at: t, deleted_at: null, version: 1 })
let n = 0
const uid = () => `0193b000-0000-7000-8000-${String(++n).padStart(12, '0')}`

const push = (caja: Dispositivo, ...filas: { tabla: string; fila: Record<string, unknown> }[]) =>
  procesarPush(db, caja, { cambios: filas.map((f) => ({ id: `ob-${++n}`, ...f })) })

async function pullTodo(caja: Dispositivo, cursor: string | null = null) {
  const todo: Record<string, Record<string, unknown>[]> = {}
  let paginas = 0
  for (;;) {
    const r = await procesarPull(db, caja, cursor)
    paginas++
    for (const [t, filas] of Object.entries(r.cambios)) (todo[t] ??= []).push(...filas)
    cursor = r.cursor
    if (r.completo) return { todo, cursor, paginas }
  }
}

beforeAll(async () => {
  ;({ db } = await crearDbPrueba())
  const [c, otro] = await db
    .insert(comercios)
    .values([{ razonSocial: 'Uno' }, { razonSocial: 'Otro' }])
    .returning({ id: comercios.id })
  const [med, cam, aje] = await db
    .insert(sedes)
    .values([
      { comercioId: c!.id, nombre: 'Medrano', codigo: 'MED' },
      { comercioId: c!.id, nombre: 'Campus', codigo: 'CAM' },
      { comercioId: otro!.id, nombre: 'Ajena', codigo: 'AJE' },
    ])
    .returning({ id: sedes.id })
  const k = await db
    .insert(cajas)
    .values([
      { comercioId: c!.id, sedeId: med!.id, nombre: 'Caja 1', numero: 1 },
      { comercioId: c!.id, sedeId: med!.id, nombre: 'Caja 2', numero: 2 },
      { comercioId: c!.id, sedeId: cam!.id, nombre: 'Caja 1', numero: 1 },
      { comercioId: otro!.id, sedeId: aje!.id, nombre: 'Caja 1', numero: 1 },
    ])
    .returning({ id: cajas.id, sedeId: cajas.sedeId, comercioId: cajas.comercioId })
  const disp = (i: number) => ({
    dispositivoId: uid(),
    comercioId: k[i]!.comercioId,
    sedeId: k[i]!.sedeId,
    cajaId: k[i]!.id,
  })
  ;[cajaA, cajaB, cajaC, ajena] = [disp(0), disp(1), disp(2), disp(3)]
  const p = await db
    .insert(perfiles)
    .values([
      {
        comercioId: c!.id,
        email: 'admin@uno.com',
        nombre: 'Admin',
        rol: 'admin',
        pinHash: '$2b$a',
      },
      { comercioId: c!.id, nombre: 'Cajera', rol: 'cajero', pinHash: '$2b$c' },
      { comercioId: c!.id, email: 'duenio@uno.com', nombre: 'Dueño', rol: 'duenio' },
    ])
    .returning({ id: perfiles.id })
  admin = p[0]!.id
  cajero = p[1]!.id
}, 30_000)

describe('push: catálogo', () => {
  const cat = uid()
  const prod = uid()

  it('acepta catálogo nuevo y es idempotente', async () => {
    const filas = [
      { tabla: 'categorias', fila: { id: cat, nombre: 'Golosinas', ...meta() } },
      {
        tabla: 'productos',
        fila: {
          id: prod,
          nombre: 'Alfajor',
          categoria_id: cat,
          proveedor_id: null,
          unidad_venta: 'unidad',
          costo: 500,
          margen_bps: null,
          precio_venta: 1000,
          alicuota_iva_bps: 2100,
          stock_minimo: 0,
          controla_stock: true,
          activo: true,
          creado_por: admin,
          revision_pendiente: false,
          ...meta(),
        },
      },
      {
        tabla: 'producto_codigos',
        fila: { id: uid(), producto_id: prod, codigo: '779000000001', ...meta() },
      },
      {
        tabla: 'config',
        fila: { clave: 'descuento_tope_bps', ambito: 'comercio', valor: 500, updated_at: T0 },
      },
    ]
    const r = await push(cajaA, ...filas)
    expect(r.rechazados).toEqual([])
    expect(r.aceptados).toHaveLength(4)
    expect((await push(cajaA, ...filas)).rechazados).toEqual([])
    const [p] = await db.select().from(productos).where(eq(productos.id, prod))
    expect(p).toMatchObject({ comercioId: cajaA.comercioId, precioVenta: 1000, version: 1 })
  })

  it('gana el cambio más reciente; uno viejo se acepta pero no pisa', async () => {
    await push(cajaB, {
      tabla: 'categorias',
      fila: { id: cat, nombre: 'Golosinas y chocolates', ...meta(T1) },
    })
    const viejo = await push(cajaA, {
      tabla: 'categorias',
      fila: { id: cat, nombre: 'Viejo', ...meta('2026-12-21T12:01:00.000Z') },
    })
    expect(viejo.rechazados).toEqual([])
    const [c] = await db.select().from(categorias).where(eq(categorias.id, cat))
    expect(c).toMatchObject({ nombre: 'Golosinas y chocolates', version: 2 })
    expect(c!.updatedAt.toISOString()).toBe(T1)
  })

  it('rechaza ids y referencias de otro comercio, y nombres duplicados', async () => {
    const r1 = await push(ajena, {
      tabla: 'categorias',
      fila: { id: cat, nombre: 'Robo', ...meta('2027-01-01T00:00:00.000Z') },
    })
    expect(r1.rechazados[0]).toMatchObject({ codigo: 'ajeno' })
    const r2 = await push(ajena, {
      tabla: 'producto_codigos',
      fila: { id: uid(), producto_id: prod, codigo: '1', ...meta() },
    })
    expect(r2.rechazados[0]).toMatchObject({ codigo: 'referencia_faltante' })
    const r3 = await push(cajaA, {
      tabla: 'categorias',
      fila: { id: uid(), nombre: 'golosinas y chocolates', ...meta() },
    })
    expect(r3.rechazados[0]).toMatchObject({ codigo: 'duplicado' })
    const r4 = await push(cajaA, {
      tabla: 'comercios',
      fila: {
        id: ajena.comercioId,
        razon_social: 'x',
        cuit: null,
        condicion_iva: null,
        ingresos_brutos: null,
        domicilio: null,
        inicio_actividades: null,
        punto_venta: null,
        ...meta(T1),
      },
    })
    expect(r4.rechazados[0]).toMatchObject({ codigo: 'ajeno' })
  })

  it('valida la fila y rechaza tablas desconocidas sin perder el resto del lote', async () => {
    const ok = uid()
    const r = await push(
      cajaA,
      { tabla: 'categorias', fila: { id: uid(), nombre: 123, ...meta() } },
      { tabla: 'sesiones', fila: { id: uid() } },
      { tabla: 'categorias', fila: { id: ok, nombre: 'Bebidas', ...meta() } },
    )
    expect(r.rechazados.map((x) => x.codigo)).toEqual(['invalido', 'tabla_desconocida'])
    expect(r.aceptados).toHaveLength(1)
  })

  it('un usuario del panel no cambia de rol ni se da de baja desde la caja', async () => {
    const base = {
      id: admin,
      nombre: 'Admin',
      pin_hash: '$2b$nuevo',
      activo: true,
      ...meta('2099-01-01T00:00:00.000Z'),
    }
    const r = await push(cajaA, { tabla: 'perfiles', fila: { ...base, rol: 'cajero' } })
    expect(r.rechazados[0]).toMatchObject({ codigo: 'perfil_del_panel' })
    expect(
      (await push(cajaA, { tabla: 'perfiles', fila: { ...base, rol: 'admin' } })).rechazados,
    ).toEqual([])
    const [p] = await db.select().from(perfiles).where(eq(perfiles.id, admin))
    expect(p).toMatchObject({ pinHash: '$2b$nuevo', email: 'admin@uno.com', rol: 'admin' })
  })
})

describe('push: operación de la caja', () => {
  const turno = uid()
  const venta = uid()

  it('acepta turno, venta, renglones, pagos y stock de su caja', async () => {
    const [prod] = await db.select({ id: productos.id }).from(productos).limit(1)
    const r = await push(
      cajaA,
      {
        tabla: 'turnos',
        fila: {
          id: turno,
          sede_id: cajaA.sedeId,
          caja_id: cajaA.cajaId,
          numero: 1,
          perfil_id: cajero,
          abierto_en: T0,
          monto_sugerido: null,
          monto_inicial: 0,
          diferencia_apertura: 0,
          motivo_diferencia_apertura: null,
          estado: 'abierto',
          cerrado_en: null,
          perfil_cierre_id: null,
          cierre_forzado: false,
          autorizado_cierre_por: null,
          diferencia: null,
          efectivo_dejado: null,
          ...meta(),
        },
      },
      {
        tabla: 'ventas',
        fila: {
          id: venta,
          sede_id: cajaA.sedeId,
          caja_id: cajaA.cajaId,
          turno_id: turno,
          perfil_id: cajero,
          numero: 1,
          fecha: T0,
          subtotal: 1000,
          descuento: 0,
          total: 1000,
          estado: 'completada',
          tipo_comprobante: null,
          punto_venta: null,
          numero_comprobante: null,
          cae: null,
          cae_vencimiento: null,
          estado_fiscal: 'no_fiscal',
          observaciones_fiscales: null,
          intentos_fiscales: 0,
          cliente_doc_tipo: null,
          cliente_doc_nro: null,
          ...meta(),
        },
      },
      {
        tabla: 'venta_items',
        fila: {
          id: uid(),
          venta_id: venta,
          producto_id: prod!.id,
          descripcion: 'Alfajor',
          cantidad: 1000,
          unidad_venta: 'unidad',
          precio_unitario: 1000,
          precio_original: null,
          alicuota_iva_bps: 2100,
          descuento: 0,
          subtotal: 1000,
          orden: 0,
          created_at: T0,
        },
      },
      {
        tabla: 'venta_pagos',
        fila: {
          id: uid(),
          venta_id: venta,
          medio: 'efectivo',
          monto: 1000,
          vuelto: 0,
          created_at: T0,
        },
      },
      {
        tabla: 'movimientos_stock',
        fila: {
          id: uid(),
          producto_id: prod!.id,
          sede_id: cajaA.sedeId,
          tipo: 'venta',
          cantidad: -1000,
          costo_unitario: null,
          motivo: null,
          venta_id: venta,
          perfil_id: cajero,
          caja_id: cajaA.cajaId,
          created_at: T0,
        },
      },
      {
        tabla: 'eventos_seguridad',
        fila: {
          id: uid(),
          sede_id: cajaA.sedeId,
          caja_id: cajaA.cajaId,
          turno_id: turno,
          perfil_id: cajero,
          autorizado_por: null,
          tipo: 'pin_ok',
          detalle: {},
          ocurrido_en: T0,
        },
      },
    )
    expect(r.rechazados).toEqual([])
    expect(r.aceptados).toHaveLength(6)
  })

  it('rechaza operación de otra sede o sobre una venta de otra caja', async () => {
    const r = await push(cajaB, {
      tabla: 'venta_pagos',
      fila: { id: uid(), venta_id: venta, medio: 'debito', monto: 1, vuelto: 0, created_at: T0 },
    })
    expect(r.rechazados[0]).toMatchObject({ codigo: 'ajeno' })
    const r2 = await push(cajaC, {
      tabla: 'eventos_seguridad',
      fila: {
        id: uid(),
        sede_id: cajaA.sedeId,
        caja_id: cajaC.cajaId,
        turno_id: null,
        perfil_id: null,
        autorizado_por: null,
        tipo: 'pin_ok',
        detalle: {},
        ocurrido_en: T0,
      },
    })
    expect(r2.rechazados[0]).toMatchObject({ codigo: 'ajeno' })
  })

  it('vales: de una venta de su caja; el pago, en un turno de su caja; bajan a todas', async () => {
    const vale = uid()
    const fila = {
      id: vale,
      venta_id: venta,
      numero: 'MED-C01-000001',
      sede_id: cajaA.sedeId,
      caja_id: cajaA.cajaId,
      perfil_id: cajero,
      monto: 700,
      created_at: T0,
    }
    // Another caja can't claim a vale of A's sale.
    const ajeno = await push(cajaB, {
      tabla: 'vales',
      fila: { ...fila, id: uid(), sede_id: cajaB.sedeId, caja_id: cajaB.cajaId },
    })
    expect(ajeno.rechazados[0]).toMatchObject({ codigo: 'ajeno' })
    expect((await push(cajaA, { tabla: 'vales', fila })).rechazados).toEqual([])

    const cobro = (caja: Dispositivo, extra: Record<string, unknown> = {}) => ({
      tabla: 'cobros_vale',
      fila: {
        id: uid(),
        vale_id: vale,
        sede_id: caja.sedeId,
        caja_id: caja.cajaId,
        turno_id: turno,
        perfil_id: cajero,
        medio: 'efectivo',
        monto: 300,
        created_at: T1,
        ...extra,
      },
    })
    // B's payment must be in a shift of B (here it uses A's).
    expect((await push(cajaB, cobro(cajaB))).rechazados[0]).toMatchObject({ codigo: 'ajeno' })
    expect((await push(cajaA, cobro(cajaA, { medio: 'vale' }))).rechazados[0]).toMatchObject({
      codigo: 'invalido',
    })
    expect((await push(cajaA, cobro(cajaA))).rechazados).toEqual([])

    // Every caja of the comercio gets them (a vale is paid anywhere); another comercio, no.
    const { todo } = await pullTodo(cajaC)
    expect(todo.vales).toEqual([expect.objectContaining({ id: vale, monto: 700 })])
    expect(todo.cobros_vale).toEqual([expect.objectContaining({ vale_id: vale, monto: 300 })])
    expect((await pullTodo(ajena)).todo.vales).toBeUndefined()
  })
})

describe('pull', () => {
  it('baja catálogo, usuarios (sin email) y el stock de la sede', async () => {
    const { todo } = await pullTodo(cajaB)
    expect(todo.comercios).toHaveLength(1)
    expect(todo.sedes).toHaveLength(2)
    expect(todo.productos?.[0]).toMatchObject({ nombre: 'Alfajor', precio_venta: 1000 })
    expect(todo.productos?.[0]).not.toHaveProperty('comercio_id')
    expect(todo.perfiles?.map((p) => p.nombre).sort()).toEqual(['Admin', 'Cajera', 'Dueño'])
    expect(todo.perfiles?.find((p) => p.nombre === 'Dueño')).toMatchObject({ pin_hash: null })
    expect(JSON.stringify(todo)).not.toContain('@uno.com')
    expect(todo.config).toEqual([
      expect.objectContaining({ clave: 'descuento_tope_bps', ambito: 'comercio', valor: 500 }),
    ])
    expect(todo.movimientos_stock).toHaveLength(1)
    // Caja A gets its own movement too (a replaced PC starts empty); Campus doesn't see Medrano.
    expect((await pullTodo(cajaA)).todo.movimientos_stock).toHaveLength(1)
    expect((await pullTodo(cajaC)).todo.movimientos_stock).toBeUndefined()
    expect((await pullTodo(ajena)).todo.productos).toBeUndefined()
  })

  it('incremental: después de una vuelta completa solo baja lo nuevo', async () => {
    const { cursor } = await pullTodo(cajaB)
    expect((await pullTodo(cajaB, cursor)).todo).toEqual({})
    await push(cajaA, {
      tabla: 'categorias',
      fila: { id: uid(), nombre: 'Cigarrillos', ...meta() },
    })
    const { todo } = await pullTodo(cajaB, cursor)
    expect(Object.keys(todo)).toEqual(['categorias'])
    expect(todo.categorias?.map((c) => c.nombre)).toEqual(['Cigarrillos'])
  })

  it('pagina sin perder ni repetir filas', async () => {
    const { cursor } = await pullTodo(cajaB)
    await db.insert(categorias).values(
      Array.from({ length: MAX_FILAS_PULL + 20 }, (_, i) => ({
        comercioId: cajaA.comercioId,
        nombre: `Cat ${i}`,
      })),
    )
    const { todo, paginas } = await pullTodo(cajaB, cursor)
    expect(paginas).toBe(2)
    const ids = todo.categorias!.map((c) => c.id)
    expect(ids).toHaveLength(MAX_FILAS_PULL + 20)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('rechaza un cursor inválido', async () => {
    await expect(procesarPull(db, cajaB, 'basura')).rejects.toMatchObject({ status: 400 })
  })
})
