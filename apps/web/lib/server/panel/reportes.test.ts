import { newId } from '@kiosco/shared'
import { beforeAll, describe, expect, it } from 'vitest'
import { crearDbPrueba } from '../../../db/testing'
import {
  cajas,
  comercios,
  perfiles,
  productos,
  sedes,
  turnos,
  ventaItems,
  ventaPagos,
  ventas,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import { reporteVentas } from './reportes'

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
    const r = await reporteVentas(db, comercioId, { desde: '2027-01-05', hasta: '2027-01-06' })
    expect(r.resumen).toEqual({
      ventas: 3,
      total: 6000_00,
      descuentos: 0,
      ticketPromedio: 2000_00,
      anuladas: 1,
      totalAnuladas: 500_00,
    })
    expect(r.porDia).toEqual([
      { dia: '2027-01-05', ventas: 1, total: 2000_00 },
      { dia: '2027-01-06', ventas: 2, total: 4000_00 },
    ])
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
      { desde: '2027-01-05', hasta: '2027-01-06', sedeId: sede.cam },
      { verCostos: true },
    )
    expect(r.resumen.total).toBe(3000_00)
    expect(r.productos[0]?.costo).toBe(4 * 300_00)
    const otro = await reporteVentas(db, otroComercio, { desde: '2027-01-01', hasta: '2027-01-31' })
    expect(otro.resumen.ventas).toBe(0)
    await expect(
      reporteVentas(db, comercioId, { desde: '2027-01-06', hasta: '2027-01-05' }),
    ).rejects.toMatchObject({ status: 400 })
  })
})
