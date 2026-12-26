import {
  agregarItem,
  CARRITO_VACIO,
  CONFIG_BALANZA_DEFAULT,
  type MedioPago,
  newId,
  type ProductoInput,
} from '@kiosco/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { sedes } from '../schema'
import {
  comprobantesDeVenta,
  encolarImpresion,
  guardarComprobantes,
  impresionesEnEspera,
  impresionesListas,
  marcarImpresa,
  seFactura,
  ventasConFactura,
} from './fiscal'
import { crearProducto } from './productos'
import { setupConAdmin } from './testing'
import { abrirTurno } from './turnos'
import { buscarParaVenta, registrarVenta } from './ventas'

const ALFAJOR: ProductoInput = {
  nombre: 'Alfajor',
  categoriaId: null,
  proveedorId: null,
  unidadVenta: 'unidad',
  costo: 50_000,
  margenBps: null,
  precioVenta: 100_000,
  alicuotaIvaBps: 2100,
  stockMinimo: 0,
  controlaStock: true,
  activo: true,
  codigos: ['7790895000997'],
  stockInicial: 10_000,
}

async function conVenta() {
  const s = await setupConAdmin()
  await crearProducto(s.db, s.actor, ALFAJOR)
  await abrirTurno(s.db, s.actor, { montoInicial: 0 })
  // Defaults to a non-cash payment: a cash-only sale isn't invoiced (it prints a comanda).
  const vender = async (medio: MedioPago = 'debito') => {
    const r = await buscarParaVenta(s.db, s.actor.sedeId, '7790895000997', CONFIG_BALANZA_DEFAULT)
    if (r.tipo !== 'producto') throw new Error(r.tipo)
    return registrarVenta(s.db, s.actor, {
      carrito: agregarItem(CARRITO_VACIO, r.producto, 1000, newId).carrito,
      pagos: [{ medio, monto: 100_000 }],
      politicaStock: 'avisar',
    })
  }
  return { ...s, vender }
}

/** A voucher as the server sends it (pull format). */
const delServidor = (
  ventaId: string,
  sedeId: string,
  cajaId: string,
  extra: Record<string, unknown> = {},
) => ({
  id: newId(),
  sede_id: sedeId,
  caja_id: cajaId,
  venta_id: ventaId,
  asociado_id: null,
  ambiente: 'homologacion',
  cuit: '20123456786',
  punto_venta: 6,
  tipo: 6,
  numero: null,
  fecha: null,
  total: 100_000,
  neto: 82_645,
  iva: 17_355,
  alicuotas: [{ alicuotaIvaBps: 2100, idArca: 5, base: 82_645, iva: 17_355 }],
  estado: 'pendiente',
  cae: null,
  cae_vencimiento: null,
  observaciones: null,
  autorizado_en: null,
  created_at: '2027-01-05T13:00:01.000Z',
  updated_at: '2027-01-05T13:00:01.000Z',
  deleted_at: null,
  version: 1,
  ...extra,
})

describe('facturas en la caja', () => {
  it('se factura solo desde que la sede factura', async () => {
    const { db, actor, vender } = await conVenta()
    const antes = await vender()
    expect(await seFactura(db, antes.id)).toBe(false)
    await db
      .update(sedes)
      .set({ facturacionDesde: new Date(Date.now() + 1).toISOString() })
      .where(eq(sedes.id, actor.sedeId))
    await new Promise((r) => setTimeout(r, 5))
    const despues = await vender()
    expect(await seFactura(db, antes.id)).toBe(false)
    expect(await seFactura(db, despues.id)).toBe(true)
  })

  it('una venta pagada solo en efectivo no se factura (sale comanda)', async () => {
    const { db, actor, vender } = await conVenta()
    await db
      .update(sedes)
      .set({ facturacionDesde: new Date(Date.now() - 1000).toISOString() })
      .where(eq(sedes.id, actor.sedeId))
    const efectivo = await vender('efectivo')
    const debito = await vender('debito')
    // A vale is credit paid another day (in cash/debit/transfer, no voucher at collection), so
    // it's treated like cash: a vale-only sale is not invoiced and never goes to ARCA.
    const vale = await vender('vale')
    expect(await seFactura(db, efectivo.id)).toBe(false)
    expect(await seFactura(db, debito.id)).toBe(true)
    expect(await seFactura(db, vale.id)).toBe(false)
    const listado = await ventasConFactura(db, actor.cajaId)
    const flags = Object.fromEntries(listado.map((v) => [v.id, v.seFactura]))
    expect(flags[efectivo.id]).toBe(false)
    expect(flags[debito.id]).toBe(true)
    expect(flags[vale.id]).toBe(false)
  })

  it('la cola ofrece una factura recién cuando llega autorizada; impresa sale de la cola', async () => {
    const { db, actor, vender } = await conVenta()
    const v = await vender()
    await encolarImpresion(db, v.id, 'factura')
    await encolarImpresion(db, v.id, 'factura') // idempotent
    const fila = delServidor(v.id, actor.sedeId, actor.cajaId)
    await guardarComprobantes(db, [fila])
    expect(await impresionesListas(db)).toEqual([])
    expect(await impresionesEnEspera(db)).toBe(1)

    await guardarComprobantes(db, [
      {
        ...fila,
        estado: 'autorizado',
        numero: 1,
        fecha: '2027-01-05',
        cae: '76012345678901',
        cae_vencimiento: '2027-01-15',
        updated_at: '2027-01-05T13:05:00.000Z',
        version: 3,
      },
    ])
    const { factura } = await comprobantesDeVenta(db, v.id)
    expect(factura).toMatchObject({ estado: 'autorizado', numero: 1, cae: '76012345678901' })
    expect(factura?.alicuotas).toEqual(fila.alicuotas)
    expect(await impresionesListas(db)).toEqual([
      { ventaId: v.id, clase: 'factura', numeroVenta: v.numero },
    ])
    expect(await impresionesEnEspera(db)).toBe(0)

    // An older copy (a late pull page) doesn't undo the authorization.
    await guardarComprobantes(db, [fila])
    expect((await comprobantesDeVenta(db, v.id)).factura?.estado).toBe('autorizado')

    await marcarImpresa(db, v.id, 'factura')
    expect(await impresionesListas(db)).toEqual([])
    // A credit note queued for the same sale waits for its own voucher.
    await encolarImpresion(db, v.id, 'nota_credito')
    expect(await impresionesListas(db)).toEqual([])
    expect(await impresionesEnEspera(db)).toBe(1)
  })

  it('el listado de facturas muestra el estado de cada venta de la caja', async () => {
    const { db, actor, vender } = await conVenta()
    await db
      .update(sedes)
      .set({ facturacionDesde: '2020-01-01T00:00:00.000Z' })
      .where(eq(sedes.id, actor.sedeId))
    const a = await vender()
    const b = await vender()
    await guardarComprobantes(db, [
      delServidor(a.id, actor.sedeId, actor.cajaId, { estado: 'rechazado', observaciones: 'x' }),
    ])
    const l = await ventasConFactura(db, actor.cajaId)
    expect(l.map((v) => [v.numero, v.seFactura, v.factura?.estado ?? null])).toEqual([
      [b.numero, true, null],
      [a.numero, true, 'rechazado'],
    ])
  })
})
