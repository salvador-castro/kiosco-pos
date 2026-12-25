/**
 * End to end, without network: two cajas (real SQLite + migrations) sync against the real
 * server code (apps/web, on PGlite). Every request/response goes through JSON, as over HTTP.
 */
import {
  agregarItem,
  CARRITO_VACIO,
  CONFIG_BALANZA_DEFAULT,
  newId,
  type ProductoInput,
} from '@kiosco/shared'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { crearDbPrueba } from '../../../web/db/testing'
import {
  cajas,
  comercios,
  comprobantes as comprobantesServidor,
  perfiles,
  sedes,
} from '../../../web/lib/server/db/schema'
import { crearComprobantesPendientes } from '../../../web/lib/server/arca/facturacion'
import {
  comprobantesDeVenta,
  encolarImpresion,
  impresionesListas,
  seFactura,
} from '../db/repos/fiscal'
import type { DbLike } from '../../../web/lib/server/db/tipo'
import { descargaInicial, type Dispositivo } from '../../../web/lib/server/panel/vincular'
import { procesarPull } from '../../../web/lib/server/sync/pull'
import { procesarPush } from '../../../web/lib/server/sync/push'
import type { Actor } from '../db/repos/comun'
import { actualizarProducto, crearProducto } from '../db/repos/productos'
import { abrirTurno } from '../db/repos/turnos'
import { buscarParaVenta, registrarVenta, stockDe } from '../db/repos/ventas'
import { aplicarVinculacion } from '../db/repos/vinculacion-servidor'
import { productos, ventas } from '../db/schema'
import { createTestDb } from '../db/testing'
import { sincronizar, type TransporteSync } from './motor'
import { estadoCola } from './repo'
import { cobrarVale, listarVales } from '../db/repos/vales'
import { enviosPendientes, recibirEnvio } from '../db/repos/stock'
import { registrarCompra } from '../../../web/lib/server/panel/stock'
import { actualizarPrecios } from '../../../web/lib/server/panel/precios'
import { detalleProducto, editarProducto } from '../../../web/lib/server/panel/producto'

const json = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** First element, or fail the test. */
function primero<T>(filas: T[]): T {
  const f = filas[0]
  if (f === undefined) throw new Error('sin filas')
  return f
}

let server: DbLike
interface Caja {
  db: ReturnType<typeof createTestDb>['db']
  actor: Actor
  transporte: TransporteSync
}
let A: Caja
let B: Caja
let dispB: Dispositivo
let adminId = ''

const ALFAJOR: ProductoInput = {
  nombre: 'Alfajor',
  categoriaId: null,
  proveedorId: null,
  unidadVenta: 'unidad',
  costo: 50_000,
  margenBps: null,
  precioVenta: 80_000,
  alicuotaIvaBps: 2100,
  stockMinimo: 0,
  controlaStock: true,
  activo: true,
  codigos: ['7790895000997'],
  stockInicial: 10_000,
}

async function caja(dispositivo: Dispositivo, adminId: string): Promise<Caja> {
  const { db } = createTestDb()
  const descarga = await descargaInicial(server, dispositivo.comercioId, dispositivo.sedeId)
  await aplicarVinculacion(
    db,
    json({ sedeId: dispositivo.sedeId, cajaId: dispositivo.cajaId, descarga }),
  )
  return {
    db,
    actor: { perfilId: adminId, cajaId: dispositivo.cajaId, sedeId: dispositivo.sedeId },
    transporte: {
      push: async (cambios) => json(await procesarPush(server, dispositivo, json({ cambios }))),
      pull: async (cursor) => json(await procesarPull(server, dispositivo, cursor)),
    },
  }
}

beforeAll(async () => {
  ;({ db: server } = await crearDbPrueba())
  const c = primero(
    await server
      .insert(comercios)
      .values({ razonSocial: 'Kiosco Uno' })
      .returning({ id: comercios.id }),
  )
  const sede = primero(
    await server
      .insert(sedes)
      .values({ comercioId: c.id, nombre: 'Medrano', codigo: 'MED' })
      .returning({ id: sedes.id }),
  )
  const k = await server
    .insert(cajas)
    .values([
      { comercioId: c.id, sedeId: sede.id, nombre: 'Caja 1', numero: 1 },
      { comercioId: c.id, sedeId: sede.id, nombre: 'Caja 2', numero: 2 },
    ])
    .returning({ id: cajas.id })
  const admin = primero(
    await server
      .insert(perfiles)
      .values({
        comercioId: c.id,
        email: 'admin@uno.com',
        nombre: 'Admin',
        rol: 'admin',
        pinHash: '$2b$10$x',
      })
      .returning({ id: perfiles.id }),
  )
  const disp = (cajaId: string): Dispositivo => ({
    dispositivoId: newId(),
    comercioId: c.id,
    sedeId: sede.id,
    cajaId,
  })
  const [k1, k2] = k
  if (!k1 || !k2) throw new Error('sin cajas')
  adminId = admin.id
  dispB = disp(k2.id)
  A = await caja(disp(k1.id), admin.id)
  B = await caja(dispB, admin.id)
}, 30_000)

describe('sincronización de punta a punta', () => {
  let alfajor = ''

  it('un producto cargado en la caja A llega a la B, con su stock', async () => {
    alfajor = await crearProducto(A.db, A.actor, ALFAJOR, new Date('2026-12-21T12:00:00.000Z'))
    const ra = await sincronizar(A.db, A.transporte)
    expect(ra.rechazados).toBe(0)
    expect(ra.enviados).toBeGreaterThanOrEqual(4) // producto, código, historial, stock
    expect((await estadoCola(A.db)).pendientes).toBe(0)

    const rb = await sincronizar(B.db, B.transporte)
    expect(rb.erroresPull).toEqual([])
    const r = await buscarParaVenta(B.db, B.actor.sedeId, '7790895000997', CONFIG_BALANZA_DEFAULT)
    expect(r.tipo).toBe('producto')
    expect((await stockDe(B.db, B.actor.sedeId, [alfajor])).get(alfajor)).toBe(10_000)
  })

  it('una venta en la B sube y el stock baja también en la A', async () => {
    await abrirTurno(B.db, B.actor, { montoInicial: 0 })
    const r = await buscarParaVenta(B.db, B.actor.sedeId, '7790895000997', CONFIG_BALANZA_DEFAULT)
    if (r.tipo !== 'producto') throw new Error(r.tipo)
    const carrito = agregarItem(CARRITO_VACIO, r.producto, 1000, newId).carrito
    await registrarVenta(B.db, B.actor, {
      carrito,
      pagos: [{ medio: 'efectivo', monto: 80_000 }],
      politicaStock: 'avisar',
    })
    const rb = await sincronizar(B.db, B.transporte)
    expect(rb.rechazados).toBe(0)
    expect((await estadoCola(B.db)).pendientes).toBe(0)

    const ra = await sincronizar(A.db, A.transporte)
    expect(ra.erroresPull).toEqual([])
    expect((await stockDe(A.db, A.actor.sedeId, [alfajor])).get(alfajor)).toBe(9_000)
  })

  it('si dos cajas editan el mismo producto, gana el cambio más reciente en las dos', async () => {
    // B edits later than A, but A syncs last: A's older change must not win.
    await actualizarProducto(
      B.db,
      B.actor,
      alfajor,
      { ...ALFAJOR, precioVenta: 95_000 },
      new Date('2026-12-21T13:05:00.000Z'),
    )
    await actualizarProducto(
      A.db,
      A.actor,
      alfajor,
      { ...ALFAJOR, precioVenta: 90_000 },
      new Date('2026-12-21T13:00:00.000Z'),
    )
    await sincronizar(B.db, B.transporte)
    const ra = await sincronizar(A.db, A.transporte)
    expect(ra.rechazados).toBe(0)
    await sincronizar(B.db, B.transporte)

    const precio = async (c: Caja) =>
      (
        await c.db
          .select({ p: productos.precioVenta })
          .from(productos)
          .where(eq(productos.id, alfajor))
          .get()
      )?.p
    expect(await precio(A)).toBe(95_000)
    expect(await precio(B)).toBe(95_000)
    expect((await estadoCola(A.db)).pendientes).toBe(0)
  })

  it('sin cambios, una vuelta no trae nada', async () => {
    const r = await sincronizar(A.db, A.transporte)
    expect(r).toMatchObject({ enviados: 0, recibidos: 0 })
  })

  it('una PC que reemplaza a otra arranca vacía y baja también el stock de su caja', async () => {
    // B's sale (its own caja) must count on the new PC too.
    const nueva = await caja(dispB, adminId)
    const r = await sincronizar(nueva.db, nueva.transporte)
    expect(r.erroresPull).toEqual([])
    expect((await stockDe(nueva.db, nueva.actor.sedeId, [alfajor])).get(alfajor)).toBe(9_000)
    // And the caja that already had its movements doesn't count them twice.
    expect((await stockDe(A.db, A.actor.sedeId, [alfajor])).get(alfajor)).toBe(9_000)
  })

  it('un vale hecho en la caja A se cobra en la B y queda pagado en las dos', async () => {
    await abrirTurno(A.db, A.actor, { montoInicial: 0 })
    const r = await buscarParaVenta(A.db, A.actor.sedeId, '7790895000997', CONFIG_BALANZA_DEFAULT)
    if (r.tipo !== 'producto') throw new Error(r.tipo)
    await registrarVenta(A.db, A.actor, {
      carrito: agregarItem(CARRITO_VACIO, r.producto, 1000, newId).carrito,
      pagos: [{ medio: 'vale', monto: r.producto.precioVenta }],
      politicaStock: 'avisar',
    })
    expect((await sincronizar(A.db, A.transporte)).rechazados).toBe(0)

    expect((await sincronizar(B.db, B.transporte)).erroresPull).toEqual([])
    const [vale] = await listarVales(B.db, { estado: 'pendientes' })
    if (!vale) throw new Error('el vale no llegó a la B')
    expect(vale.pendiente).toBe(r.producto.precioVenta)
    await cobrarVale(B.db, B.actor, { valeId: vale.id, monto: vale.pendiente, medio: 'efectivo' })
    expect((await sincronizar(B.db, B.transporte)).rechazados).toBe(0)

    expect((await sincronizar(A.db, A.transporte)).erroresPull).toEqual([])
    expect(await listarVales(A.db, { estado: 'pendientes' })).toEqual([])
    expect(await listarVales(A.db, { estado: 'pagados' })).toHaveLength(1)
    expect(await listarVales(B.db, { estado: 'pendientes' })).toEqual([])
  })
  it('una PC que reemplaza a otra no repite números de turno ni de venta', async () => {
    const nueva = await caja(dispB, adminId)
    // Opened before its first sync: takes number 1, which the server already has.
    const turno = await abrirTurno(nueva.db, nueva.actor, { montoInicial: 0 })
    expect(turno.numero).toBe(1)
    expect((await sincronizar(nueva.db, nueva.transporte)).rechazados).toBe(1)
    // That sync learned the caja's numbers: the shift moved past them and goes up now.
    expect((await sincronizar(nueva.db, nueva.transporte)).rechazados).toBe(0)
    expect(await estadoCola(nueva.db)).toMatchObject({ pendientes: 0, conError: 0 })

    const r = await buscarParaVenta(
      nueva.db,
      nueva.actor.sedeId,
      '7790895000997',
      CONFIG_BALANZA_DEFAULT,
    )
    if (r.tipo !== 'producto') throw new Error(r.tipo)
    const venta = await registrarVenta(nueva.db, nueva.actor, {
      carrito: agregarItem(CARRITO_VACIO, r.producto, 1000, newId).carrito,
      pagos: [{ medio: 'efectivo', monto: r.producto.precioVenta }],
      politicaStock: 'avisar',
    })
    expect(venta.numero).toBe(2) // B already sold #1
    expect((await sincronizar(nueva.db, nueva.transporte)).rechazados).toBe(0)
  })
  it('una venta hecha con una versión anterior (sin los últimos números) se renumera y sube', async () => {
    const nueva = await caja(dispB, adminId)
    // Products come down, but an app before 0.6.2 ignored the caja's last numbers.
    await sincronizar(nueva.db, {
      push: nueva.transporte.push,
      pull: async (c) => ({ ...(await nueva.transporte.pull(c)), ultimos: undefined }),
    })
    await abrirTurno(nueva.db, nueva.actor, { montoInicial: 0 })
    const r = await buscarParaVenta(
      nueva.db,
      nueva.actor.sedeId,
      '7790895000997',
      CONFIG_BALANZA_DEFAULT,
    )
    if (r.tipo !== 'producto') throw new Error(r.tipo)
    const venta = await registrarVenta(nueva.db, nueva.actor, {
      carrito: agregarItem(CARRITO_VACIO, r.producto, 1000, newId).carrito,
      pagos: [{ medio: 'vale', monto: r.producto.precioVenta }],
      politicaStock: 'avisar',
    })
    expect(venta.numero).toBe(1) // the server already has #1 and #2 of this caja
    expect((await sincronizar(nueva.db, nueva.transporte)).rechazados).toBeGreaterThan(0)
    expect((await sincronizar(nueva.db, nueva.transporte)).rechazados).toBe(0)
    expect(await estadoCola(nueva.db)).toMatchObject({ pendientes: 0, conError: 0 })
    const [v] = await nueva.db.select().from(ventas).where(eq(ventas.id, venta.id))
    expect(v?.numero).toBe(3)
    const [vale] = await listarVales(nueva.db, { estado: 'pendientes', busqueda: '000003' })
    expect(vale?.numero).toMatch(/-000003$/)
  })
  it('una compra del panel llega como envío, la A lo recibe y el stock sube en las dos', async () => {
    const comercioId = dispB.comercioId
    await registrarCompra(
      server,
      { comercioId, perfilId: adminId },
      {
        proveedorId: null,
        proveedorNuevo: 'Distribuidora',
        numeroComprobante: null,
        fecha: '2026-12-24',
        notas: null,
        items: [
          {
            productoId: alfajor,
            cantidad: 24_000,
            costoUnitario: 55_000,
            reparto: [{ sedeId: B.actor.sedeId, cantidad: 24_000 }],
          },
        ],
      },
    )
    await sincronizar(A.db, A.transporte)
    await sincronizar(B.db, B.transporte)
    const antes = (await stockDe(B.db, B.actor.sedeId, [alfajor])).get(alfajor) ?? 0
    const [envio] = await enviosPendientes(A.db, A.actor.sedeId)
    if (!envio) throw new Error('sin envío')
    expect(await enviosPendientes(B.db, B.actor.sedeId)).toHaveLength(1)

    await recibirEnvio(A.db, A.actor, { envioId: envio.id, recibido: [], notas: null })
    const ra = await sincronizar(A.db, A.transporte)
    expect(ra.rechazados).toBe(0)
    expect((await estadoCola(A.db)).pendientes).toBe(0)

    const rb = await sincronizar(B.db, B.transporte)
    expect(rb.erroresPull).toEqual([])
    expect(await enviosPendientes(B.db, B.actor.sedeId)).toEqual([])
    expect((await stockDe(B.db, B.actor.sedeId, [alfajor])).get(alfajor)).toBe(antes + 24_000)
    // The new cost came down too.
    const p = await B.db.select().from(productos).where(eq(productos.id, alfajor)).get()
    expect(p?.costo).toBe(55_000)
  })

  it('con la sede facturando, la factura de una venta de la B baja a la B autorizada', async () => {
    await server
      .update(sedes)
      .set({
        cuit: '20123456786',
        condicionIva: 'responsable_inscripto',
        puntoVenta: 6,
        facturacionDesde: new Date(Date.now() - 1000),
      })
      .where(eq(sedes.id, B.actor.sedeId))
    await sincronizar(B.db, B.transporte)
    const r = await buscarParaVenta(B.db, B.actor.sedeId, '7790895000997', CONFIG_BALANZA_DEFAULT)
    if (r.tipo !== 'producto') throw new Error(r.tipo)
    const v = await registrarVenta(B.db, B.actor, {
      carrito: agregarItem(CARRITO_VACIO, r.producto, 1000, newId).carrito,
      // A non-cash payment (exact total: a card gives no change) — a cash-only sale prints
      // a comanda and isn't invoiced.
      pagos: [{ medio: 'debito', monto: r.producto.precioVenta }],
      politicaStock: 'avisar',
    })
    expect(await seFactura(B.db, v.id)).toBe(true)
    await encolarImpresion(B.db, v.id, 'factura')
    await sincronizar(B.db, B.transporte)

    // The server invoices it (ARCA is simulated here: authorized by hand).
    await crearComprobantesPendientes(server, dispB.comercioId, [v.id])
    await server
      .update(comprobantesServidor)
      .set({ estado: 'autorizado', numero: 1, fecha: '2026-12-24', cae: '76012345678901' })
      .where(eq(comprobantesServidor.ventaId, v.id))
    const rb = await sincronizar(B.db, B.transporte)
    expect(rb.erroresPull).toEqual([])
    const { factura } = await comprobantesDeVenta(B.db, v.id)
    expect(factura).toMatchObject({ tipo: 6, numero: 1, estado: 'autorizado', total: v.total })
    expect(await impresionesListas(B.db)).toEqual([
      { ventaId: v.id, clase: 'factura', numeroVenta: v.numero },
    ])
    // The other caja of the sede gets it too (read-only mirror), without anything to print.
    await sincronizar(A.db, A.transporte)
    expect((await comprobantesDeVenta(A.db, v.id)).factura?.cae).toBe('76012345678901')
    expect(await impresionesListas(A.db)).toEqual([])
  })

  it('un precio cambiado en el panel (también el de la sede) llega a las cajas', async () => {
    const actorPanel = { comercioId: dispB.comercioId, perfilId: adminId }
    await actualizarPrecios(server, actorPanel, {
      base: 'precio',
      porcentajeBps: 1_000,
      confirmar: true,
    })
    const d = await detalleProducto(server, dispB.comercioId, alfajor)
    await editarProducto(server, actorPanel, alfajor, {
      ...d.producto,
      sedes: [
        { sedeId: B.actor.sedeId, habilitado: true, precioVenta: 123_400, stockMinimo: null },
      ],
    })
    const rb = await sincronizar(B.db, B.transporte)
    expect(rb.erroresPull).toEqual([])
    const p = await B.db.select().from(productos).where(eq(productos.id, alfajor)).get()
    expect(p?.precioVenta).toBe(d.producto.precioVenta)
    const r = await buscarParaVenta(B.db, B.actor.sedeId, '7790895000997', CONFIG_BALANZA_DEFAULT)
    if (r.tipo !== 'producto') throw new Error(r.tipo)
    expect(r.producto.precioVenta).toBe(123_400)
  })
})
