import {
  agregarItem,
  CARRITO_VACIO,
  CONFIG_BALANZA_DEFAULT,
  newId,
  type ProductoInput,
} from '@kiosco/shared'
import { describe, expect, it } from 'vitest'
import { cajaLocal } from './comercio'
import { guardarAjustes, leerConfig } from './config'
import {
  actualizarProducto,
  crearProducto,
  guardarValoresSede,
  listarPendientesRevision,
  listarProductos,
  obtenerProducto,
  revisarProducto,
} from './productos'
import { actualizarSede, crearCaja, crearSede, listarSedes, vincularEstaPC } from './sedes'
import { setupConAdmin } from './testing'
import { abrirTurno } from './turnos'
import { crearUsuario } from './usuarios'
import { buscarParaVenta, guardarCarrito, registrarVenta } from './ventas'

const producto = (extra: Partial<ProductoInput> = {}): ProductoInput => ({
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
  codigos: ['1234'],
  stockInicial: null,
  ...extra,
})

async function dosSedes() {
  const s = await setupConAdmin()
  const campus = await s.otraSede()
  const actorCampus = { ...s.actor, cajaId: campus.cajaId, sedeId: campus.sedeId }
  const encargado = await crearUsuario(s.db, s.pins, s.actor, {
    nombre: 'Enc',
    rol: 'encargado',
    sedes: [s.actor.sedeId],
    pin: '730194',
    pinConfirmacion: '730194',
  })
  const actorEnc = { ...s.actor, perfilId: encargado.id }
  return { ...s, campus, actorCampus, encargado, actorEnc }
}

const eventos = (sqlite: Awaited<ReturnType<typeof setupConAdmin>>['sqlite'], tipo: string) =>
  (
    sqlite
      .prepare('select sede_id, caja_id, turno_id, detalle from eventos_seguridad where tipo = ?')
      .all(tipo) as { sede_id: string; caja_id: string; turno_id: string | null; detalle: string }[]
  ).map((e) => ({ ...e, detalle: JSON.parse(e.detalle) as Record<string, unknown> }))

describe('producto_sede: precio y habilitación por sede', () => {
  it('el precio propio solo cambia esa sede; deshabilitado no se vende ahí', async () => {
    const { db, actor, actorCampus, campus } = await dosSedes()
    const id = await crearProducto(db, actor, producto())
    await guardarValoresSede(db, actor, id, campus.sedeId, {
      habilitado: true,
      precioVenta: 95_000,
      stockMinimo: 2_000,
    })

    const [med] = (await listarProductos(db, actor.sedeId)).filas
    const [cam] = (await listarProductos(db, campus.sedeId)).filas
    expect(med).toMatchObject({ precioVenta: 80_000, precioPropio: false, stockMinimo: 0 })
    expect(cam).toMatchObject({ precioVenta: 95_000, precioPropio: true, stockMinimo: 2_000 })
    const enCampus = await buscarParaVenta(db, actorCampus.sedeId, '1234', CONFIG_BALANZA_DEFAULT)
    expect(enCampus).toMatchObject({ tipo: 'producto', producto: { precioVenta: 95_000 } })

    await guardarValoresSede(db, actor, id, campus.sedeId, {
      habilitado: false,
      precioVenta: null,
      stockMinimo: null,
    })
    expect(await buscarParaVenta(db, campus.sedeId, '1234', CONFIG_BALANZA_DEFAULT)).toEqual({
      tipo: 'inactivo',
      nombre: 'Alfajor',
    })
    expect((await listarProductos(db, campus.sedeId)).total).toBe(0)
    expect((await listarProductos(db, campus.sedeId, { estado: 'inactivos' })).total).toBe(1)

    // Back to all defaults → the row is soft-deleted (no row = general values).
    await guardarValoresSede(db, actor, id, campus.sedeId, {
      habilitado: true,
      precioVenta: null,
      stockMinimo: null,
    })
    const detalle = await obtenerProducto(db, id, campus.sedeId)
    expect(detalle?.porSede.find((s) => s.sedeId === campus.sedeId)).toMatchObject({
      habilitado: true,
      precioVenta: null,
    })
  })

  it('el historial de precios lleva la sede del precio propio', async () => {
    const { db, sqlite, actor, campus } = await dosSedes()
    const id = await crearProducto(db, actor, producto())
    await guardarValoresSede(db, actor, id, campus.sedeId, {
      habilitado: true,
      precioVenta: 95_000,
      stockMinimo: null,
    })
    expect(
      sqlite
        .prepare(
          'select sede_id, precio_anterior, precio_nuevo from historial_precios order by rowid',
        )
        .all(),
    ).toEqual([
      { sede_id: null, precio_anterior: null, precio_nuevo: 80_000 },
      { sede_id: campus.sedeId, precio_anterior: 80_000, precio_nuevo: 95_000 },
    ])
  })
})

describe('encargado y catálogo', () => {
  it('su producto queda habilitado solo en su sede, sin costo, con precio propio y pendiente de revisión', async () => {
    const { db, actorEnc, campus, actor } = await dosSedes()
    const id = await crearProducto(
      db,
      actorEnc,
      producto({ costo: 50_000, margenBps: 6_000, stockInicial: 6_000 }),
    )
    const p = await obtenerProducto(db, id, actor.sedeId)
    expect(p).toMatchObject({
      costo: 0,
      margenBps: null,
      precioVenta: 80_000,
      revisionPendiente: true,
      creadoPor: actorEnc.perfilId,
      creadoPorNombre: 'Enc',
      stock: 6_000,
    })
    expect(p?.porSede).toEqual([
      expect.objectContaining({ sedeId: campus.sedeId, habilitado: false, precioVenta: null }),
      expect.objectContaining({ sedeId: actor.sedeId, habilitado: true, precioVenta: 80_000 }),
    ])
    // Sold right away in their sede; not visible in the other one.
    expect((await buscarParaVenta(db, actor.sedeId, '1234', CONFIG_BALANZA_DEFAULT)).tipo).toBe(
      'producto',
    )
    expect((await buscarParaVenta(db, campus.sedeId, '1234', CONFIG_BALANZA_DEFAULT)).tipo).toBe(
      'inactivo',
    )
    expect(await listarPendientesRevision(db)).toEqual([
      expect.objectContaining({ id, creadoPor: 'Enc', sedesHabilitadas: ['Medrano'] }),
    ])
  })

  it('el stock mínimo que carga al crear queda solo como mínimo de su sede', async () => {
    const { db, actorEnc, campus, actor } = await dosSedes()
    const id = await crearProducto(db, actorEnc, producto({ stockMinimo: 5_000 }))
    const p = await obtenerProducto(db, id, actor.sedeId)
    expect(p?.stockMinimo).toBe(0)
    expect(p?.porSede).toEqual([
      expect.objectContaining({ sedeId: campus.sedeId, stockMinimo: null }),
      expect.objectContaining({ sedeId: actor.sedeId, stockMinimo: 5_000 }),
    ])
  })

  it('el encargado cambia datos, el precio general y habilita su sede, pero no el costo ni el precio de otra sede', async () => {
    const { db, actor, actorEnc, campus } = await dosSedes()
    const id = await crearProducto(db, actor, producto())
    // Datos descriptivos y el precio de venta general: sí.
    await actualizarProducto(
      db,
      actorEnc,
      id,
      producto({ nombre: 'Alfajor triple', codigos: ['1234', '5678'], precioVenta: 90_000 }),
    )
    // El costo (y demás valores generales): no.
    await expect(actualizarProducto(db, actorEnc, id, producto({ costo: 1 }))).rejects.toThrow(
      /solo los cambian el dueño o el admin/,
    )

    // Habilita y pone mínimo en su sede: sí; fijar un precio propio de sede: no.
    await guardarValoresSede(db, actorEnc, id, actor.sedeId, {
      habilitado: true,
      precioVenta: null,
      stockMinimo: 5_000,
    })
    await expect(
      guardarValoresSede(db, actorEnc, id, actor.sedeId, {
        habilitado: true,
        precioVenta: 70_000,
        stockMinimo: 5_000,
      }),
    ).rejects.toThrow(/lo fijan el dueño o el admin/)
    // Otra sede: ni siquiera tiene acceso.
    await expect(
      guardarValoresSede(db, actorEnc, id, campus.sedeId, {
        habilitado: false,
        precioVenta: null,
        stockMinimo: null,
      }),
    ).rejects.toThrow(/acceso a esa sede/)
    const [fila] = (await listarProductos(db, actor.sedeId)).filas
    expect(fila).toMatchObject({ nombre: 'Alfajor triple', precioVenta: 90_000 })
  })

  it('revisar: solo dueño/admin, marca revisado y queda el evento', async () => {
    const { db, sqlite, actor, actorEnc } = await dosSedes()
    const id = await crearProducto(db, actorEnc, producto())
    await expect(revisarProducto(db, actorEnc, id)).rejects.toThrow(/permiso/)
    await revisarProducto(db, actor, id)
    expect(await listarPendientesRevision(db)).toEqual([])
    expect(eventos(sqlite, 'producto_revisado')).toEqual([
      expect.objectContaining({
        detalle: expect.objectContaining({ producto_id: id, creado_por: actorEnc.perfilId }),
      }),
    ])
    await expect(revisarProducto(db, actor, id)).rejects.toThrow(/ya estaba revisado/)
  })
})

describe('sedes y cajas', () => {
  it('nombre y código únicos; número y nombre de caja únicos por sede', async () => {
    const { db, actor } = await setupConAdmin()
    await expect(
      crearSede(db, actor, { nombre: 'medrano', codigo: 'XX', domicilio: '' }),
    ).rejects.toThrow(/Ya existe una sede/)
    await expect(
      crearSede(db, actor, { nombre: 'Otra', codigo: 'med', domicilio: '' }),
    ).rejects.toThrow(/El código MED ya lo usa/)
    const campus = await crearSede(db, actor, { nombre: 'Campus', codigo: 'CAM', domicilio: '' })
    await crearCaja(db, actor, campus, { nombre: 'Caja 1', numero: 1 }) // same as Medrano: OK
    await expect(crearCaja(db, actor, actor.sedeId, { nombre: 'Otra', numero: 1 })).rejects.toThrow(
      /número 1 ya existe/,
    )
    await expect(
      actualizarSede(db, actor, actor.sedeId, {
        nombre: 'Medrano',
        codigo: 'MED',
        domicilio: '',
        activa: false,
      }),
    ).rejects.toThrow(/sede de esta caja/)
    expect((await listarSedes(db)).map((s) => [s.codigo, s.cajas.length])).toEqual([
      ['CAM', 1],
      ['MED', 1],
    ])
  })

  it('revincular: admin o dueño, sin turno abierto ni carrito; queda el evento', async () => {
    const { db, sqlite, pins, actor, otraSede } = await setupConAdmin()
    const campus = await otraSede()
    const enc = await crearUsuario(db, pins, actor, {
      nombre: 'Enc',
      rol: 'encargado',
      sedes: [actor.sedeId],
      pin: '730194',
      pinConfirmacion: '730194',
    })
    await expect(vincularEstaPC(db, { ...actor, perfilId: enc.id }, campus.cajaId)).rejects.toThrow(
      /permiso/,
    )
    const duenia = await crearUsuario(db, pins, actor, {
      nombre: 'Marta',
      rol: 'duenio',
      pin: '581937',
      pinConfirmacion: '581937',
    })
    const actorDuenia = { ...actor, perfilId: duenia.id }

    await abrirTurno(db, actor, { montoInicial: 0 })
    await expect(vincularEstaPC(db, actor, campus.cajaId)).rejects.toThrow(/turno abierto/)
    sqlite.prepare("update turnos set estado = 'cerrado'").run()
    await guardarCarrito(db, actor, {
      items: [
        {
          id: newId(),
          productoId: 'x',
          descripcion: 'x',
          unidadVenta: 'unidad',
          cantidad: 1000,
          precioUnitario: 1,
          precioOriginal: null,
          precioAutorizadoPor: null,
          alicuotaIvaBps: 2100,
          controlaStock: false,
        },
      ],
      descuento: null,
    })
    await expect(vincularEstaPC(db, actor, campus.cajaId)).rejects.toThrow(/venta en curso/)
    sqlite.prepare('delete from carrito_actual').run()

    await vincularEstaPC(db, actorDuenia, campus.cajaId)
    expect(await cajaLocal(db)).toMatchObject({
      id: campus.cajaId,
      sede: { id: campus.sedeId, codigo: 'CAM' },
    })
    expect(
      sqlite.prepare("select perfil_id from eventos_seguridad where tipo = 'caja_vinculada'").get(),
    ).toEqual({ perfil_id: duenia.id })
    expect(eventos(sqlite, 'caja_vinculada')).toEqual([
      expect.objectContaining({
        caja_id: actor.cajaId,
        detalle: {
          caja_anterior: actor.cajaId,
          sede_anterior: actor.sedeId,
          caja_nueva: campus.cajaId,
          sede_nueva: campus.sedeId,
        },
      }),
    ])
    expect(
      sqlite.prepare('select count(*) n from pin_estado where caja_id = ?').get(campus.cajaId),
    ).toEqual({
      n: 1,
    })
  })
})

describe('ajustes por permiso', () => {
  it('impresora y ancho son del dueño/admin; el encargado ya no los cambia', async () => {
    const { db, actor, actorEnc } = await dosSedes()
    // Printer and width now need ajustes.impresora (admin/dueño only).
    await guardarAjustes(db, actor, { impresora: 'EPSON', ancho_ticket: 32 })
    expect(await leerConfig(db)).toMatchObject({ impresora: 'EPSON', ancho_ticket: 32 })
    await expect(guardarAjustes(db, actorEnc, { impresora: 'OTRA' })).rejects.toThrow(/permiso/)
    await expect(guardarAjustes(db, actorEnc, { ancho_ticket: 48 })).rejects.toThrow(/permiso/)
    await expect(guardarAjustes(db, actorEnc, { pagina_codigos: 'sin_acentos' })).rejects.toThrow(
      /permiso/,
    )
    await expect(guardarAjustes(db, actorEnc, { autobloqueo_min: 5 })).rejects.toThrow(/permiso/)
    // Sending unchanged values of keys it can't edit is fine (the screen sends them all).
    await guardarAjustes(db, actorEnc, { impresora: 'EPSON', ancho_ticket: 32 })
  })
})

describe('venta en una sede', () => {
  it('lleva sede, caja y turno; el stock baja en esa sede; los eventos llevan el turno', async () => {
    const { db, sqlite, actor, campus } = await dosSedes()
    await crearProducto(db, actor, producto({ stockInicial: 10_000 }))
    const { id: turno } = await abrirTurno(db, actor, { montoInicial: 0 })
    const r = await buscarParaVenta(db, actor.sedeId, '1234', CONFIG_BALANZA_DEFAULT)
    if (r.tipo !== 'producto') throw new Error(r.tipo)
    const { carrito } = agregarItem(CARRITO_VACIO, r.producto, 2000, newId)
    await registrarVenta(db, actor, {
      carrito: { ...carrito, descuento: { tipo: 'porcentaje', valor: 1000, autorizadoPor: null } },
      pagos: [{ medio: 'efectivo', monto: 200_000 }],
      politicaStock: 'avisar',
    })
    expect(sqlite.prepare('select sede_id, caja_id, turno_id from ventas').get()).toEqual({
      sede_id: actor.sedeId,
      caja_id: actor.cajaId,
      turno_id: turno,
    })
    const [enMedrano] = (await listarProductos(db, actor.sedeId)).filas
    const [enCampus] = (await listarProductos(db, campus.sedeId)).filas
    expect([enMedrano?.stock, enCampus?.stock]).toEqual([8_000, 0])
    expect(eventos(sqlite, 'descuento_aplicado')).toEqual([
      expect.objectContaining({ sede_id: actor.sedeId, caja_id: actor.cajaId, turno_id: turno }),
    ])
  })
})
