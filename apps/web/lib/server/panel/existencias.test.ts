import { newId } from '@kiosco/shared'
import { beforeAll, describe, expect, it } from 'vitest'
import { crearDbPrueba } from '../../../db/testing'
import {
  comercios,
  movimientosStock,
  productos,
  productoSede,
  proveedores,
  sedes,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import { existencias } from './existencias'

let db: DbLike
let comercioId = ''
let otro = ''
let prov = ''
const p: Record<string, string> = {}
const sede: Record<string, string> = {}

beforeAll(async () => {
  ;({ db } = await crearDbPrueba())
  const [c] = await db.insert(comercios).values({ razonSocial: 'Buffet' }).returning()
  const [o] = await db.insert(comercios).values({ razonSocial: 'Otro' }).returning()
  comercioId = c!.id
  otro = o!.id
  for (const [k, nombre, codigo] of [
    ['cam', 'Campus', 'CAM'],
    ['med', 'Medrano', 'MED'],
  ] as const) {
    const [s] = await db.insert(sedes).values({ comercioId, nombre, codigo }).returning()
    sede[k] = s!.id
  }
  const [pv] = await db.insert(proveedores).values({ comercioId, nombre: 'Coca SA' }).returning()
  prov = pv!.id
  const alta = async (nombre: string, v: Partial<typeof productos.$inferInsert>) => {
    const [x] = await db
      .insert(productos)
      .values({ comercioId, nombre, precioVenta: 100_00, ...v })
      .returning()
    return x!.id
  }
  p.coca = await alta('Coca', { proveedorId: prov, stockMinimo: 6_000 })
  p.agua = await alta('Agua', { stockMinimo: 0 })
  p.queso = await alta('Queso', { unidadVenta: 'kg', stockMinimo: 1_000 })
  p.servicio = await alta('Carga SUBE', { controlaStock: false, stockMinimo: 5_000 })
  // Medrano has its own minimum for Agua; Queso isn't sold in Medrano.
  await db.insert(productoSede).values([
    { comercioId, productoId: p.agua!, sedeId: sede.med!, stockMinimo: 2_000 },
    { comercioId, productoId: p.queso!, sedeId: sede.med!, habilitado: false },
  ])
  const mov = (productoId: string, sedeId: string, cantidad: number) => ({
    id: newId(),
    comercioId,
    productoId,
    sedeId,
    tipo: 'compra' as const,
    cantidad,
    createdAt: new Date(),
  })
  await db.insert(movimientosStock).values([
    mov(p.coca!, sede.cam!, 24_000),
    mov(p.coca!, sede.cam!, -20_000), // Campus: 4 (min 6) → faltante
    mov(p.coca!, sede.med!, 10_000), // Medrano: 10
    mov(p.agua!, sede.med!, 2_000), // Medrano: 2 (own min 2) → faltante
    mov(p.queso!, sede.cam!, 1_500), // Campus: 1,5 kg (min 1)
  ])
  await db.insert(productos).values({ comercioId: otro, nombre: 'Ajeno', precioVenta: 1 })
}, 60_000)

describe('stock de todas las sedes en el panel', () => {
  it('suma los movimientos por sede y marca los faltantes con el mínimo de cada sede', async () => {
    const r = await existencias(db, comercioId)
    expect(r.sedes.map((s) => s.nombre)).toEqual(['Campus', 'Medrano'])
    expect(r.faltantes).toBe(2)
    const fila = (n: string) => {
      const x = r.productos.find((y) => y.nombre === n)
      return x?.sedes.map((s) => [
        s.sedeId === sede.cam ? 'cam' : 'med',
        s.stock,
        s.minimo,
        s.faltante,
      ])
    }
    expect(r.productos.map((x) => x.nombre)).toEqual(['Agua', 'Coca', 'Queso'])
    expect(fila('Coca')).toEqual([
      ['cam', 4_000, 6_000, true],
      ['med', 10_000, 6_000, false],
    ])
    expect(fila('Agua')).toEqual([
      ['cam', 0, 0, false],
      ['med', 2_000, 2_000, true],
    ])
    expect(fila('Queso')).toEqual([['cam', 1_500, 1_000, false]])
  })

  it('filtra solo faltantes, por proveedor y por nombre; no ve otro comercio', async () => {
    const f = await existencias(db, comercioId, { soloFaltantes: true })
    expect(f.productos.map((x) => x.nombre)).toEqual(['Agua', 'Coca'])
    const pr = await existencias(db, comercioId, { proveedorId: prov })
    expect(pr.productos.map((x) => x.nombre)).toEqual(['Coca'])
    const b = await existencias(db, comercioId, { busqueda: 'que' })
    expect(b.productos.map((x) => x.nombre)).toEqual(['Queso'])
    const ajeno = await existencias(db, otro)
    expect(ajeno.productos.map((x) => x.nombre)).toEqual(['Ajeno'])
    expect(ajeno.sedes).toEqual([])
  })
})
