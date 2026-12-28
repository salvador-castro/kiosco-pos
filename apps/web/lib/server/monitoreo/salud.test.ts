import { newId } from '@kiosco/shared'
import { describe, expect, it } from 'vitest'
import { crearDbPrueba } from '../../../db/testing'
import { cajas, comercios, comprobantes, perfiles, sedes, turnos, ventas } from '../db/schema'
import type { DbLike } from '../db/tipo'
import { revisarSalud } from './salud'

const AHORA = new Date('2027-02-01T18:00:00Z')

async function preparar() {
  const { db } = await crearDbPrueba()
  const [c] = await db.insert(comercios).values({ razonSocial: 'Buffet' }).returning()
  const comercioId = c!.id
  const [s] = await db
    .insert(sedes)
    .values({ comercioId, nombre: 'Campus', codigo: 'CAM' })
    .returning()
  const [x] = await db
    .insert(cajas)
    .values({ comercioId, sedeId: s!.id, nombre: 'Caja 1', numero: 1 })
    .returning()
  const [p] = await db
    .insert(perfiles)
    .values({ comercioId, nombre: 'Dueño', rol: 'duenio', email: 'd@b.com' })
    .returning()

  let contador = 0
  /** Inserts a voucher of `estado` created `edadMin` minutes before AHORA. */
  const comp = async (
    estado: 'pendiente' | 'en_proceso' | 'autorizado' | 'rechazado',
    edadMin: number,
    extra: Record<string, unknown> = {},
  ) => {
    const turnoId = newId()
    const ventaId = newId()
    const numero = ++contador
    const fecha = new Date(AHORA.getTime() - edadMin * 60_000)
    await db.insert(turnos).values({
      id: turnoId,
      comercioId,
      sedeId: s!.id,
      cajaId: x!.id,
      numero,
      perfilId: p!.id,
      abiertoEn: fecha,
    })
    await db.insert(ventas).values({
      id: ventaId,
      comercioId,
      sedeId: s!.id,
      cajaId: x!.id,
      turnoId,
      perfilId: p!.id,
      numero,
      fecha,
      subtotal: 1000_00,
      total: 1000_00,
    })
    await db.insert(comprobantes).values({
      comercioId,
      sedeId: s!.id,
      cajaId: x!.id,
      ventaId,
      ambiente: 'produccion',
      cuit: '30711415749',
      puntoVenta: 6,
      tipo: 6,
      total: 1000_00,
      neto: 826_45,
      iva: 173_55,
      alicuotas: [],
      estado,
      createdAt: fecha,
      ...extra,
    })
  }

  return { db: db as DbLike, comp }
}

describe('chequeo de salud del servidor', () => {
  it('no reporta nada cuando todo está en orden', async () => {
    const { db, comp } = await preparar()
    await comp('autorizado', 120, { numero: 1, fecha: '2027-02-01', cae: 'CAE-1' })
    await comp('pendiente', 5) // recién pedida: todavía no es un atasco
    expect(await revisarSalud(db, { ahora: AHORA, atascoMinutos: 30 })).toEqual([])
  })

  it('reporta facturas rechazadas y facturas atascadas', async () => {
    const { db, comp } = await preparar()
    await comp('rechazado', 10, { observaciones: 'CUIT del emisor no habilitado' })
    await comp('pendiente', 45)
    await comp('en_proceso', 90, { numero: 10, fecha: '2027-02-01' })
    await comp('autorizado', 200, { numero: 2, fecha: '2027-02-01', cae: 'CAE-2' })
    await comp('pendiente', 5) // dentro del umbral: no cuenta

    const problemas = await revisarSalud(db, { ahora: AHORA, atascoMinutos: 30 })
    const porTipo = Object.fromEntries(problemas.map((p) => [p.tipo, p]))
    expect(porTipo['facturas_rechazadas']?.resumen).toContain('1 factura')
    expect(porTipo['facturas_rechazadas']?.detalle[0]).toContain('CUIT del emisor no habilitado')
    expect(porTipo['facturas_atascadas']?.resumen).toContain('2 factura')
  })
})
