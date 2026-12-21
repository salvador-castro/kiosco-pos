import { agregarItem, CARRITO_VACIO, newId, type ProductoInput } from '@kiosco/shared'
import { describe, expect, it } from 'vitest'
import { armarTicket, aTexto } from '@/impresion/ticket'
import { CONFIG_BALANZA_DEFAULT } from '@kiosco/shared'
import { CONFIG_VALORES_DEFAULT, guardarAjustes, leerConfig } from './config'
import { crearProducto } from './productos'
import { actualizarSede } from './sedes'
import { setupConAdmin } from './testing'
import { abrirTurno } from './turnos'
import { crearUsuario } from './usuarios'
import {
  buscarParaVenta,
  registrarCajonManual,
  registrarReimpresion,
  registrarVenta,
  ultimaVenta,
  ventaParaTicket,
} from './ventas'

const eventos = (sqlite: Awaited<ReturnType<typeof setupConAdmin>>['sqlite']) =>
  sqlite
    .prepare('select tipo, autorizado_por, detalle from eventos_seguridad order by rowid')
    .all() as { tipo: string; autorizado_por: string | null; detalle: string }[]

describe('guardarAjustes', () => {
  it('guarda solo lo que cambia, con evento (anterior/nuevo) y outbox para las claves del comercio', async () => {
    const { db, sqlite, actor, contar } = await setupConAdmin()
    sqlite.prepare('delete from eventos_seguridad').run()
    const cambios = await guardarAjustes(db, actor, {
      descuento_tope_bps: 500,
      stock_negativo: 'avisar', // same as default: not a change
      impresora: '  EPSON TM-T20  ',
      ticket_pie: '',
    })
    expect(cambios).toEqual(['descuento_tope_bps', 'impresora'])
    expect(await leerConfig(db)).toMatchObject({
      descuento_tope_bps: 500,
      impresora: 'EPSON TM-T20',
      ticket_pie: null,
    })
    expect(eventos(sqlite).map((e) => JSON.parse(e.detalle))).toEqual([
      { clave: 'descuento_tope_bps', valor_anterior: '0', valor_nuevo: '500' },
      { clave: 'impresora', valor_anterior: 'null', valor_nuevo: '"EPSON TM-T20"' },
    ])
    // descuento_tope_bps is comercio-wide (synced); impresora is per caja.
    expect(contar('outbox', "tabla = 'config'")).toBe(1)

    // A key that wasn't stored yet (added after the wizard) is inserted.
    await guardarAjustes(db, actor, { cajon_al_cobrar_efectivo: true })
    expect((await leerConfig(db)).cajon_al_cobrar_efectivo).toBe(true)
  })

  it('valida los valores y exige admin', async () => {
    const { db, pins, actor } = await setupConAdmin()
    await expect(guardarAjustes(db, actor, { descuento_tope_bps: 20_000 })).rejects.toThrow(/100%/)
    await expect(
      guardarAjustes(db, actor, { balanza: { ...CONFIG_BALANZA_DEFAULT, prefijos: ['30'] } }),
    ).rejects.toThrow(/20 a 29/)
    await expect(guardarAjustes(db, actor, { ancho_ticket: 40 as 48 })).rejects.toThrow()

    const enc = await crearUsuario(db, pins, actor, {
      nombre: 'Enc',
      rol: 'encargado',
      sedes: [actor.sedeId],
      pin: '730194',
      pinConfirmacion: '730194',
    })
    await expect(
      guardarAjustes(db, { ...actor, perfilId: enc.id }, { autobloqueo_min: 5 }),
    ).rejects.toThrow(/permiso/)
    expect((await leerConfig(db)).autobloqueo_min).toBe(CONFIG_VALORES_DEFAULT.autobloqueo_min)
  })
})

describe('ticket', () => {
  it('ventaParaTicket arma los datos de la venta; reimpresión y cajón manual quedan auditados', async () => {
    const { db, sqlite, actor, admin } = await setupConAdmin()
    const base: ProductoInput = {
      nombre: 'Alfajor',
      categoriaId: null,
      proveedorId: null,
      unidadVenta: 'unidad',
      costo: 0,
      margenBps: null,
      precioVenta: 80_000,
      alicuotaIvaBps: 2100,
      stockMinimo: 0,
      controlaStock: false,
      activo: true,
      codigos: ['1234'],
      stockInicial: null,
    }
    await crearProducto(db, actor, base)
    await abrirTurno(db, actor, { montoInicial: 0 })
    expect(await ultimaVenta(db, actor.cajaId)).toBeNull()
    const r = await buscarParaVenta(db, actor.sedeId, '1234', CONFIG_BALANZA_DEFAULT)
    if (r.tipo !== 'producto') throw new Error(r.tipo)
    const { carrito } = agregarItem(CARRITO_VACIO, r.producto, 2000, newId)
    const venta = await registrarVenta(db, actor, {
      carrito,
      pagos: [{ medio: 'efectivo', monto: 200_000 }],
      politicaStock: 'avisar',
    })

    const datos = await ventaParaTicket(db, venta.id)
    expect(datos).toMatchObject({
      comercio: { nombre: 'Kiosco Demo' },
      emisor: { cuit: null },
      sede: { nombre: 'Medrano', codigo: 'MED', domicilio: 'Medrano 951' },
      caja: { nombre: 'Caja 1', numero: 1 },
      venta: { numero: 1, total: 160_000 },
      cajero: 'Diego',
      items: [{ descripcion: 'Alfajor', cantidad: 2000, subtotal: 160_000 }],
      pagos: [{ medio: 'efectivo', monto: 160_000, vuelto: 40_000 }],
    })
    const texto = aTexto(armarTicket(datos, { ancho: 48 }), 48)
    expect(texto).toContain('MED-C01-000001')
    expect(texto).not.toContain('CUIT') // no fiscal data configured yet

    // A sede with its own fiscal data issues its tickets (each sede may be another taxpayer).
    await actualizarSede(db, actor, actor.sedeId, {
      nombre: 'Medrano',
      codigo: 'MED',
      domicilio: 'Medrano 951',
      razonSocial: 'Kiosco Medrano SRL',
      cuit: '20-11111111-2',
      condicionIva: 'monotributo',
      puntoVenta: '6',
    })
    const lineasConDatos = armarTicket(await ventaParaTicket(db, venta.id), { ancho: 48 })
    // The sede's razón social replaces the comercio's name at the top.
    expect(lineasConDatos[0]).toMatchObject({ texto: 'Kiosco Medrano SRL', grande: true })
    const conDatos = aTexto(lineasConDatos, 48)
    expect(conDatos).toContain('CUIT 20-11111111-2 · Monotributo')

    expect(await ultimaVenta(db, actor.cajaId)).toEqual({ id: venta.id, numero: 1 })
    sqlite.prepare('delete from eventos_seguridad').run()
    await registrarReimpresion(db, actor, { id: venta.id, numero: 1 })
    await registrarCajonManual(db, actor, admin.id)
    expect(eventos(sqlite).map((e) => [e.tipo, e.autorizado_por, JSON.parse(e.detalle)])).toEqual([
      ['ticket_reimpreso', null, { venta_id: venta.id, numero: 1 }],
      ['cajon_abierto_manual', admin.id, {}],
    ])
  })
})
