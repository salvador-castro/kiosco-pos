import { newId } from '@kiosco/shared'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { crearDbPrueba } from '../../../db/testing'
import {
  cajas,
  comercios,
  envios,
  historialPrecios,
  movimientosStock,
  perfiles,
  productos,
  proveedores,
  sedes,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import { procesarPull } from '../sync/pull'
import { procesarPush } from '../sync/push'
import {
  ajustarStock,
  anularCompra,
  anularEnvio,
  crearEnvioManual,
  listarCompras,
  listarEnvios,
  registrarCompra,
} from './stock'
import type { Dispositivo } from './vincular'

let db: DbLike
let actor: { comercioId: string; perfilId: string }
let med = ''
let cam = ''
let cajaMed: Dispositivo
let cajaCam: Dispositivo
let alfajor = ''
let coca = ''
const T = '2026-12-24T10:00:00.000Z'

const push = (caja: Dispositivo, ...filas: { tabla: string; fila: Record<string, unknown> }[]) =>
  procesarPush(db, caja, { cambios: filas.map((f) => ({ id: newId(), ...f })) })

/** What a caja sends when it receives an envío: the reception and one movement per item. */
function recepcion(caja: Dispositivo, envioId: string, items: [string, number][]) {
  const id = newId()
  return [
    {
      tabla: 'recepciones',
      fila: {
        id,
        sede_id: caja.sedeId,
        caja_id: caja.cajaId,
        envio_id: envioId,
        perfil_id: actor.perfilId,
        notas: null,
        created_at: T,
      },
    },
    ...items.map(([producto, cantidad]) => ({
      tabla: 'movimientos_stock',
      fila: {
        id: newId(),
        producto_id: producto,
        sede_id: caja.sedeId,
        tipo: 'recepcion',
        cantidad,
        costo_unitario: null,
        motivo: null,
        venta_id: null,
        recepcion_id: id,
        perfil_id: actor.perfilId,
        caja_id: caja.cajaId,
        created_at: T,
      },
    })),
  ]
}

beforeAll(async () => {
  ;({ db } = await crearDbPrueba())
  const [c] = await db.insert(comercios).values({ razonSocial: 'Uno' }).returning()
  const [p] = await db
    .insert(perfiles)
    .values({ comercioId: c!.id, nombre: 'Dueño', rol: 'duenio', email: 'd@uno.com' })
    .returning()
  actor = { comercioId: c!.id, perfilId: p!.id }
  const s = await db
    .insert(sedes)
    .values([
      { comercioId: c!.id, nombre: 'Medrano', codigo: 'MED' },
      { comercioId: c!.id, nombre: 'Campus', codigo: 'CAM' },
    ])
    .returning()
  med = s[0]!.id
  cam = s[1]!.id
  const k = await db
    .insert(cajas)
    .values([
      { comercioId: c!.id, sedeId: med, nombre: 'Caja 1', numero: 1 },
      { comercioId: c!.id, sedeId: cam, nombre: 'Caja 1', numero: 1 },
    ])
    .returning()
  const disp = (i: number): Dispositivo => ({
    dispositivoId: newId(),
    comercioId: c!.id,
    sedeId: k[i]!.sedeId,
    cajaId: k[i]!.id,
  })
  cajaMed = disp(0)
  cajaCam = disp(1)
  const prods = await db
    .insert(productos)
    .values([
      { id: newId(), comercioId: c!.id, nombre: 'Alfajor', precioVenta: 100_000, costo: 40_000 },
      { id: newId(), comercioId: c!.id, nombre: 'Coca', precioVenta: 240_000, costo: 100_000 },
    ])
    .returning()
  alfajor = prods[0]!.id
  coca = prods[1]!.id
})

describe('compras y envíos', () => {
  let envioMed = ''
  let envioCam = ''

  it('una compra actualiza el costo y genera un envío por sede', async () => {
    const r = await registrarCompra(db, actor, {
      proveedorId: null,
      proveedorNuevo: 'Distribuidora Sur',
      numeroComprobante: 'A-0001-123',
      fecha: '2026-12-24',
      notas: null,
      items: [
        {
          productoId: alfajor,
          cantidad: 48_000,
          costoUnitario: 50_000,
          reparto: [
            { sedeId: med, cantidad: 20_000 },
            { sedeId: cam, cantidad: 28_000 },
          ],
        },
        {
          productoId: coca,
          cantidad: 12_000,
          costoUnitario: 100_000,
          reparto: [{ sedeId: cam, cantidad: 10_000 }],
        },
      ],
    })
    expect(r.envios).toEqual([1, 2])
    const [a] = await db.select().from(productos).where(eq(productos.id, alfajor))
    expect(a).toMatchObject({ costo: 50_000, margenBps: 10_000, precioVenta: 100_000 })
    // Only the changed cost goes to the history.
    expect(await db.select().from(historialPrecios)).toMatchObject([
      { productoId: alfajor, costoAnterior: 40_000, costoNuevo: 50_000, motivo: 'compra' },
    ])
    expect(await db.select().from(proveedores)).toHaveLength(1)
    const [compra] = await listarCompras(db, actor.comercioId)
    expect(compra).toMatchObject({ proveedor: 'Distribuidora Sur', total: 3_600_000, items: 2 })
    const lista = await listarEnvios(db, actor.comercioId)
    envioMed = lista.find((e) => e.sede === 'Medrano')!.id
    envioCam = lista.find((e) => e.sede === 'Campus')!.id
    expect(lista.find((e) => e.id === envioCam)!.items).toHaveLength(2)
  })

  it('cada caja baja solo los envíos de su sede', async () => {
    const r = await procesarPull(db, cajaMed, null)
    expect(r.cambios.envios?.map((e) => e.id)).toEqual([envioMed])
    expect(r.cambios.envio_items).toHaveLength(1)
  })

  it('al recibir entra el stock, el envío queda recibido y se ve la diferencia', async () => {
    const r = await push(
      cajaCam,
      ...recepcion(cajaCam, envioCam, [
        [alfajor, 27_000],
        [coca, 10_000],
      ]),
    )
    expect(r.rechazados).toEqual([])
    const e = (await listarEnvios(db, actor.comercioId)).find((x) => x.id === envioCam)!
    expect(e.estado).toBe('recibido')
    expect(e.recibidoPor).toBe('Dueño')
    expect(e.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ producto: 'Alfajor', enviado: 28_000, recibido: 27_000 }),
        expect.objectContaining({ producto: 'Coca', enviado: 10_000, recibido: 10_000 }),
      ]),
    )
    // The received state goes down to the sede's cajas.
    const pull = await procesarPull(db, cajaCam, null)
    expect(pull.cambios.envios?.[0]).toMatchObject({ estado: 'recibido' })
    expect(pull.cambios.recepciones).toHaveLength(1)
  })

  it('un envío no se recibe dos veces, ni desde otra sede', async () => {
    const dos = await push(cajaCam, ...recepcion(cajaCam, envioCam, [[alfajor, 1_000]]))
    expect(dos.rechazados.map((x) => x.codigo)).toEqual(['duplicado', 'referencia_faltante'])
    const ajena = await push(
      cajaCam,
      ...recepcion(cajaCam, envioMed, [[alfajor, 1_000]]).slice(0, 1),
    )
    expect(ajena.rechazados[0]).toMatchObject({ codigo: 'ajeno' })
  })

  it('un envío manual se anula solo si está pendiente, y anulado no se recibe', async () => {
    const m = await crearEnvioManual(db, actor, {
      sedeId: med,
      notas: 'de casa',
      items: [{ productoId: coca, cantidad: 6_000 }],
    })
    expect(m.numero).toBe(3)
    await anularEnvio(db, actor, m.id)
    const [e] = await db.select().from(envios).where(eq(envios.id, m.id))
    expect(e?.estado).toBe('anulado')
    await expect(anularEnvio(db, actor, envioCam)).rejects.toMatchObject({ status: 409 })
    const r = await push(cajaMed, ...recepcion(cajaMed, m.id, []))
    expect(r.rechazados[0]).toMatchObject({ codigo: 'invalido', motivo: 'El envío fue anulado' })
  })

  it('anular la compra revierte el stock recibido y cancela los envíos pendientes', async () => {
    const [compra] = await listarCompras(db, actor.comercioId)
    expect(compra!.anulada).toBe(false)
    await anularCompra(db, actor, compra!.id)

    const envs = await db.select().from(envios).where(eq(envios.compraId, compra!.id))
    expect(envs.find((e) => e.sedeId === med)!.estado).toBe('anulado')
    expect(envs.find((e) => e.sedeId === cam)!.estado).toBe('recibido')

    // Reversal: negative ajuste for exactly what entered Campus (alfajor 27_000, coca 10_000).
    const ajustes = (await db.select().from(movimientosStock)).filter(
      (m) => m.tipo === 'ajuste' && m.compraId === compra!.id,
    )
    expect(ajustes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ productoId: alfajor, sedeId: cam, cantidad: -27_000 }),
        expect.objectContaining({ productoId: coca, sedeId: cam, cantidad: -10_000 }),
      ]),
    )
    expect(ajustes).toHaveLength(2)

    const [after] = await listarCompras(db, actor.comercioId)
    expect(after!.anulada).toBe(true)
    await expect(anularCompra(db, actor, compra!.id)).rejects.toMatchObject({ status: 409 })
  })

  it('rechaza productos o sedes de otro comercio', async () => {
    const [otro] = await db.insert(comercios).values({ razonSocial: 'Otro' }).returning()
    const [p] = await db
      .insert(perfiles)
      .values({ comercioId: otro!.id, nombre: 'X', rol: 'duenio', email: 'x@otro.com' })
      .returning()
    const ajeno = { comercioId: otro!.id, perfilId: p!.id }
    await expect(
      crearEnvioManual(db, ajeno, {
        sedeId: med,
        notas: null,
        items: [{ productoId: coca, cantidad: 1000 }],
      }),
    ).rejects.toMatchObject({ status: 400 })
    expect(await listarEnvios(db, ajeno.comercioId)).toEqual([])
  })
})

describe('ajustarStock', () => {
  it('corrige el stock a un valor con un movimiento ajuste, y rechaza sin cambio', async () => {
    // Medrano never received the alfajor envío, so its stock starts at 0.
    const r1 = await ajustarStock(db, actor, {
      productoId: alfajor,
      sedeId: med,
      cantidadNueva: 5_000,
      motivo: 'Conteo inicial',
    })
    expect(r1).toEqual({ cantidadAnterior: 0, cantidadNueva: 5_000 })
    const r2 = await ajustarStock(db, actor, {
      productoId: alfajor,
      sedeId: med,
      cantidadNueva: 3_000,
      motivo: 'Faltaban 2',
    })
    expect(r2).toEqual({ cantidadAnterior: 5_000, cantidadNueva: 3_000 })

    const movs = (await db.select().from(movimientosStock)).filter(
      (m) => m.tipo === 'ajuste' && m.productoId === alfajor && m.sedeId === med,
    )
    expect(movs.map((m) => m.cantidad).sort((a, b) => a - b)).toEqual([-2_000, 5_000])

    // Setting it to the current value changes nothing.
    await expect(
      ajustarStock(db, actor, {
        productoId: alfajor,
        sedeId: med,
        cantidadNueva: 3_000,
        motivo: 'x',
      }),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('rechaza producto o sede de otro comercio', async () => {
    await expect(
      ajustarStock(
        db,
        { comercioId: newId(), perfilId: actor.perfilId },
        { productoId: alfajor, sedeId: med, cantidadNueva: 1_000, motivo: 'x' },
      ),
    ).rejects.toMatchObject({ status: 404 })
  })
})
