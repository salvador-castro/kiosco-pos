import { newId } from '@kiosco/shared'
import { beforeAll, describe, expect, it } from 'vitest'
import { crearDbPrueba } from '../../../db/testing'
import {
  cajas,
  comercios,
  comprobantes,
  perfiles,
  productos,
  sedes,
  turnos,
  ventaItems,
  ventaPagos,
  ventas,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import { facturasEmitidas, reporteVentas } from './reportes'

let db: DbLike
let comercioId = ''
let otroComercio = ''
const sede: Record<string, string> = {}
const caja: Record<string, string> = {}
let perfilId = ''
let productoId = ''
let numero = 0

async function venta(
  donde: 'cam' | 'med',
  fecha: string,
  total: number,
  pagos: [string, number, number?][],
  { estado = 'completada' as 'completada' | 'anulada', comercio = comercioId } = {},
) {
  const id = newId()
  const turnoId = newId()
  await db.insert(turnos).values({
    id: turnoId,
    comercioId: comercio,
    sedeId: sede[donde]!,
    cajaId: caja[donde]!,
    numero: ++numero,
    perfilId,
    abiertoEn: new Date(fecha),
  })
  await db.insert(ventas).values({
    id,
    comercioId: comercio,
    sedeId: sede[donde]!,
    cajaId: caja[donde]!,
    turnoId,
    perfilId,
    numero,
    fecha: new Date(fecha),
    subtotal: total,
    total,
    estado,
    createdAt: new Date(fecha),
    updatedAt: new Date(fecha),
  })
  await db.insert(ventaItems).values({
    id: newId(),
    comercioId: comercio,
    ventaId: id,
    productoId,
    descripcion: 'Café',
    cantidad: 2000,
    unidadVenta: 'unidad',
    precioUnitario: total / 2,
    alicuotaIvaBps: 2100,
    subtotal: total,
    orden: 0,
    createdAt: new Date(fecha),
  })
  for (const [medio, monto, vuelto = 0] of pagos) {
    await db.insert(ventaPagos).values({
      id: newId(),
      comercioId: comercio,
      ventaId: id,
      medio: medio as 'efectivo',
      monto,
      vuelto,
      createdAt: new Date(fecha),
    })
  }
  return id
}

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
    const [x] = await db
      .insert(cajas)
      .values({ comercioId, sedeId: s!.id, nombre: 'Caja 1', numero: 1 })
      .returning()
    caja[k] = x!.id
  }
  const [p] = await db
    .insert(perfiles)
    .values({ comercioId, nombre: 'Dueño', rol: 'duenio', email: 'd@b.com' })
    .returning()
  perfilId = p!.id
  const [pr] = await db
    .insert(productos)
    .values({
      comercioId,
      nombre: 'Café',
      costo: 300_00,
      precioVenta: 1000_00,
      alicuotaIvaBps: 2100,
    })
    .returning()
  productoId = pr!.id

  // 23:30 in Argentina on the 5th is already the 6th in UTC: it counts on the 5th.
  await venta('cam', '2027-01-06T02:30:00Z', 2000_00, [['efectivo', 2000_00, 500_00]])
  await venta('cam', '2027-01-06T13:00:00Z', 1000_00, [
    ['debito', 600_00],
    ['efectivo', 400_00],
  ])
  await venta('med', '2027-01-06T14:00:00Z', 3000_00, [['transferencia', 3000_00]])
  await venta('med', '2027-01-06T15:00:00Z', 500_00, [['efectivo', 500_00]], { estado: 'anulada' })
  // Outside the range, and another comercio.
  await venta('cam', '2027-01-08T13:00:00Z', 9000_00, [['efectivo', 9000_00]])
  const [o] = await db.insert(comercios).values({ razonSocial: 'Otro' }).returning()
  otroComercio = o!.id
}, 60_000)

describe('reporte de ventas', () => {
  it('cuenta por día de Argentina, sede, medio y producto; las anuladas aparte', async () => {
    const r = await reporteVentas(db, comercioId, {
      desde: '2027-01-05',
      hasta: '2027-01-06',
      agrupacion: 'dia',
    })
    expect(r.resumen).toEqual({
      ventas: 3,
      total: 6000_00,
      descuentos: 0,
      ticketPromedio: 2000_00,
      anuladas: 1,
      totalAnuladas: 500_00,
    })
    expect(r.porPeriodo).toEqual([
      { periodo: '2027-01-05', ventas: 1, total: 2000_00 },
      { periodo: '2027-01-06', ventas: 2, total: 4000_00 },
    ])
    expect(r.porVendedor).toEqual([{ id: perfilId, nombre: 'Dueño', ventas: 3, total: 6000_00 }])
    expect(r.vendedores.map((v) => v.id)).toContain(perfilId)
    expect(r.porSede.map((s) => [s.nombre, s.ventas, s.total])).toEqual([
      ['Campus', 2, 3000_00],
      ['Medrano', 1, 3000_00],
    ])
    expect(r.porMedio).toEqual([
      { medio: 'transferencia', ventas: 1, total: 3000_00 },
      { medio: 'efectivo', ventas: 2, total: 2400_00 },
      { medio: 'debito', ventas: 1, total: 600_00 },
    ])
    expect(r.productos).toEqual([
      {
        productoId,
        descripcion: 'Café',
        unidad: 'unidad',
        cantidad: 6000,
        total: 6000_00,
        costo: null,
      },
    ])
  })

  it('por sede, con costo estimado solo si se pide, y nada de otro comercio', async () => {
    const r = await reporteVentas(
      db,
      comercioId,
      { desde: '2027-01-05', hasta: '2027-01-06', sedeId: sede.cam, agrupacion: 'dia' },
      { verCostos: true },
    )
    expect(r.resumen.total).toBe(3000_00)
    expect(r.productos[0]?.costo).toBe(4 * 300_00)
    const otro = await reporteVentas(db, otroComercio, {
      desde: '2027-01-01',
      hasta: '2027-01-31',
      agrupacion: 'dia',
    })
    expect(otro.resumen.ventas).toBe(0)
    await expect(
      reporteVentas(db, comercioId, {
        desde: '2027-01-06',
        hasta: '2027-01-05',
        agrupacion: 'dia',
      }),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('agrupa por mes y por hora de Argentina', async () => {
    const mes = await reporteVentas(db, comercioId, {
      desde: '2027-01-01',
      hasta: '2027-01-31',
      agrupacion: 'mes',
    })
    // Dos ventas el 6, una el 8 (todas de enero): un solo mes.
    expect(mes.porPeriodo).toEqual([{ periodo: '2027-01', ventas: 4, total: 15_000_00 }])

    const hora = await reporteVentas(db, comercioId, {
      desde: '2027-01-05',
      hasta: '2027-01-06',
      agrupacion: 'hora',
    })
    // 02:30Z = 23h del 5; 13:00Z = 10h del 6; 14:00Z = 11h del 6 (Argentina = UTC-3).
    expect(hora.porPeriodo).toEqual([
      { periodo: '2027-01-05T23:00', ventas: 1, total: 2000_00 },
      { periodo: '2027-01-06T10:00', ventas: 1, total: 1000_00 },
      { periodo: '2027-01-06T11:00', ventas: 1, total: 3000_00 },
    ])
  })

  it('filtra por vendedor', async () => {
    const propio = await reporteVentas(db, comercioId, {
      desde: '2027-01-05',
      hasta: '2027-01-06',
      perfilId,
      agrupacion: 'dia',
    })
    expect(propio.resumen.ventas).toBe(3)
    const ajeno = await reporteVentas(db, comercioId, {
      desde: '2027-01-05',
      hasta: '2027-01-06',
      perfilId: newId(),
      agrupacion: 'dia',
    })
    expect(ajeno.resumen.ventas).toBe(0)
  })
})

describe('facturas para el contador', () => {
  it('solo las autorizadas del comercio en el rango, ordenadas por fecha', async () => {
    const vA = await venta('cam', '2027-02-10T13:00:00Z', 1000_00, [['debito', 1000_00]])
    const vB = await venta('cam', '2027-02-11T13:00:00Z', 2000_00, [['debito', 2000_00]])
    const vPend = await venta('cam', '2027-02-12T13:00:00Z', 3000_00, [['debito', 3000_00]])
    const vFuera = await venta('cam', '2027-03-01T13:00:00Z', 4000_00, [['debito', 4000_00]])
    const base = (ventaId: string, extra: Record<string, unknown>) => ({
      id: newId(),
      comercioId,
      sedeId: sede.cam!,
      cajaId: caja.cam!,
      ventaId,
      ambiente: 'produccion' as const,
      cuit: '30711415749',
      puntoVenta: 6,
      tipo: 6,
      total: 1000_00,
      neto: 826_45,
      iva: 173_55,
      alicuotas: [],
      ...extra,
    })
    await db.insert(comprobantes).values([
      // Inserted out of order on purpose; the result must come back by fecha.
      base(vB, {
        numero: 101,
        fecha: '2027-02-11',
        estado: 'autorizado',
        cae: 'CAE-B',
        caeVencimiento: '2027-02-21',
        total: 2000_00,
        neto: 1652_90,
        iva: 347_10,
      }),
      base(vA, {
        numero: 100,
        fecha: '2027-02-10',
        estado: 'autorizado',
        cae: 'CAE-A',
        caeVencimiento: '2027-02-20',
      }),
      base(vPend, { estado: 'pendiente' }), // no CAE yet: excluded
      base(vFuera, {
        numero: 102,
        fecha: '2027-03-01',
        estado: 'autorizado',
        cae: 'CAE-C',
        caeVencimiento: '2027-03-11',
      }), // out of range
    ])
    const f = await facturasEmitidas(db, comercioId, { desde: '2027-02-01', hasta: '2027-02-28' })
    expect(f.map((x) => x.numero)).toEqual([100, 101])
    expect(f[0]).toMatchObject({
      fecha: '2027-02-10',
      tipo: 6,
      puntoVenta: 6,
      cae: 'CAE-A',
      caeVencimiento: '2027-02-20',
      neto: 826_45,
      iva: 173_55,
      total: 1000_00,
    })
    expect(f.some((x) => x.cae === 'CAE-C')).toBe(false)
  })
})
