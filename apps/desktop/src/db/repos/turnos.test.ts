import {
  agregarItem,
  CARRITO_VACIO,
  CONFIG_BALANZA_DEFAULT,
  newId,
  type ProductoInput,
} from '@kiosco/shared'
import { describe, expect, it } from 'vitest'
import { crearProducto } from './productos'
import { setupConAdmin } from './testing'
import {
  abrirTurno,
  cerrarTurno,
  efectivoEnCaja,
  eventosDeTurno,
  listarTurnos,
  montoSugerido,
  registrarMovimientoCaja,
  resumenTurno,
  turnoAbierto,
  zDiario,
} from './turnos'
import { crearUsuario } from './usuarios'
import { buscarParaVenta, guardarCarrito, registrarItemQuitado, registrarVenta } from './ventas'

const T = (h: number) => new Date(Date.UTC(2026, 10, 19, h, 0, 0))

const alfajor: ProductoInput = {
  nombre: 'Alfajor',
  categoriaId: null,
  proveedorId: null,
  unidadVenta: 'unidad',
  costo: 50_000,
  margenBps: 6_000,
  precioVenta: 80_000,
  alicuotaIvaBps: 2100,
  stockMinimo: 0,
  controlaStock: false,
  activo: true,
  codigos: ['7790895000997'],
  stockInicial: null,
}

async function escenario() {
  const s = await setupConAdmin()
  await crearProducto(s.db, s.actor, alfajor)
  const cajero = await crearUsuario(s.db, s.pins, s.actor, {
    nombre: 'Ana',
    rol: 'cajero',
    sedes: [s.actor.sedeId],
    pin: '4826',
    pinConfirmacion: '4826',
  })
  const encargado = await crearUsuario(s.db, s.pins, s.actor, {
    nombre: 'Beto',
    rol: 'encargado',
    sedes: [s.actor.sedeId],
    pin: '739154',
    pinConfirmacion: '739154',
  })
  const actorCaj = { ...s.actor, perfilId: cajero.id }
  const actorEnc = { ...s.actor, perfilId: encargado.id }
  /** Charges `unidades` alfajores ($800 c/u) with the given medio. */
  const vender = async (
    actor: typeof s.actor,
    unidades: number,
    medio: 'efectivo' | 'debito' = 'efectivo',
    now = T(13),
  ) => {
    const r = await buscarParaVenta(s.db, actor.sedeId, '7790895000997', CONFIG_BALANZA_DEFAULT)
    if (r.tipo !== 'producto') throw new Error(r.tipo)
    const c = agregarItem(CARRITO_VACIO, r.producto, unidades * 1000, newId).carrito
    return registrarVenta(
      s.db,
      actor,
      { carrito: c, pagos: [{ medio, monto: unidades * 80_000 }], politicaStock: 'avisar' },
      now,
    )
  }
  return { ...s, actorCaj, actorEnc, cajero, encargado, vender }
}

describe('apertura', () => {
  it('el primer turno no tiene sugerido; el siguiente arranca con lo que dejó el anterior', async () => {
    const { db, actorCaj, actorEnc } = await escenario()
    const t1 = await abrirTurno(db, actorCaj, { montoInicial: 500_000 }, T(11))
    expect(t1).toMatchObject({ numero: 1, diferencia: 0 })
    expect(await montoSugerido(db, actorCaj.cajaId)).toBeNull()
    await cerrarTurno(
      db,
      actorCaj,
      { turnoId: t1.id, declaracion: { efectivo: 500_000 }, efectivoDejado: 300_000 },
      T(15),
    )
    expect(await montoSugerido(db, actorCaj.cajaId)).toBe(300_000)

    const t2 = await abrirTurno(
      db,
      actorEnc,
      { montoInicial: 290_000, motivoDiferencia: '  faltaba un billete  ' },
      T(16),
    )
    expect(t2).toMatchObject({ numero: 2, diferencia: -10_000 })
    const r = await resumenTurno(db, t2.id)
    expect(r.turno).toMatchObject({
      montoSugerido: 300_000,
      montoInicial: 290_000,
      diferenciaApertura: -10_000,
      motivoDiferenciaApertura: 'faltaba un billete',
      duenio: 'Beto',
    })
  })

  it('no se abre dos veces', async () => {
    const { db, actorCaj, actorEnc } = await escenario()
    await abrirTurno(db, actorCaj, { montoInicial: 0 })
    await expect(abrirTurno(db, actorEnc, { montoInicial: 0 })).rejects.toThrow(/Ya hay un turno/)
  })
})

describe('solo el dueño del turno vende y mueve efectivo', () => {
  it('otro usuario no puede cobrar en el turno ajeno', async () => {
    const { db, actorCaj, actorEnc, vender } = await escenario()
    await abrirTurno(db, actorCaj, { montoInicial: 0 })
    await expect(vender(actorEnc, 1)).rejects.toThrow(/El turno abierto es de Ana/)
    await expect(
      registrarMovimientoCaja(db, actorEnc, { tipo: 'ingreso', monto: 100, motivo: 'cambio' }),
    ).rejects.toThrow(/El turno abierto es de Ana/)
    await expect(vender(actorCaj, 1)).resolves.toMatchObject({ numero: 1 })
  })
})

describe('retiros e ingresos', () => {
  it('ingreso libre con motivo; retiro del cajero con PIN de encargado y sin pasar el efectivo', async () => {
    const { db, sqlite, actorCaj, encargado, vender } = await escenario()
    const t = await abrirTurno(db, actorCaj, { montoInicial: 100_000 })
    await vender(actorCaj, 2) // +160.000 efectivo
    await registrarMovimientoCaja(db, actorCaj, {
      tipo: 'ingreso',
      monto: 40_000,
      motivo: 'cambio',
    })
    expect(await efectivoEnCaja(db, t.id)).toBe(300_000)

    await expect(
      registrarMovimientoCaja(db, actorCaj, { tipo: 'ingreso', monto: 1, motivo: ' ' }),
    ).rejects.toThrow(/motivo/)
    await expect(
      registrarMovimientoCaja(db, actorCaj, { tipo: 'retiro', monto: 50_000, motivo: 'proveedor' }),
    ).rejects.toThrow(/autorización de un encargado/)
    await expect(
      registrarMovimientoCaja(db, actorCaj, {
        tipo: 'retiro',
        monto: 50_000,
        motivo: 'proveedor',
        autorizadoPor: actorCaj.perfilId, // a cajero can't authorize
      }),
    ).rejects.toThrow(/Quien autorizó no tiene permiso/)
    await expect(
      registrarMovimientoCaja(db, actorCaj, {
        tipo: 'retiro',
        monto: 300_001,
        motivo: 'proveedor',
        autorizadoPor: encargado.id,
      }),
    ).rejects.toThrow(/No podés retirar más/)

    await registrarMovimientoCaja(db, actorCaj, {
      tipo: 'retiro',
      monto: 250_000,
      motivo: 'pago proveedor',
      autorizadoPor: encargado.id,
    })
    expect(await efectivoEnCaja(db, t.id)).toBe(50_000)
    expect(
      sqlite
        .prepare(
          "select perfil_id, autorizado_por, detalle from eventos_seguridad where tipo = 'retiro_autorizado'",
        )
        .get(),
    ).toEqual({
      perfil_id: actorCaj.perfilId,
      autorizado_por: encargado.id,
      detalle: expect.stringContaining('"monto":250000'),
    })
    expect(
      sqlite.prepare("select count(*) n from outbox where tabla = 'movimientos_caja'").get(),
    ).toEqual({ n: 2 })
  })

  it('el encargado retira sin pedir PIN', async () => {
    const { db, actorEnc, vender } = await escenario()
    await abrirTurno(db, actorEnc, { montoInicial: 0 })
    await vender(actorEnc, 1)
    await expect(
      registrarMovimientoCaja(db, actorEnc, { tipo: 'retiro', monto: 80_000, motivo: 'banco' }),
    ).resolves.toBeTruthy()
  })
})

describe('cierre', () => {
  it('arqueo ciego, retiro de cierre, efectivo que queda y todo con outbox', async () => {
    const { db, sqlite, actorCaj, vender } = await escenario()
    const t = await abrirTurno(db, actorCaj, { montoInicial: 100_000 }, T(11))
    await vender(actorCaj, 2) // efectivo 160.000
    await vender(actorCaj, 1, 'debito') // débito 80.000
    sqlite.prepare('delete from outbox').run()

    const r = await cerrarTurno(
      db,
      actorCaj,
      { turnoId: t.id, declaracion: { efectivo: 259_000 }, efectivoDejado: 100_000 },
      T(15),
    )
    expect(r.arqueo.lineas).toEqual([
      {
        medio: 'efectivo',
        calculado: 260_000,
        declarado: 259_000,
        contado: true,
        diferencia: -1_000,
      },
      { medio: 'debito', calculado: 80_000, declarado: 80_000, contado: false, diferencia: 0 },
    ])
    expect(r).toMatchObject({ retiroCierre: 159_000, forzado: false })
    expect(await turnoAbierto(db, actorCaj.cajaId)).toBeNull()

    const resumen = await resumenTurno(db, t.id)
    expect(resumen.turno).toMatchObject({
      estado: 'cerrado',
      diferencia: -1_000,
      efectivoDejado: 100_000,
      cierreForzado: false,
      cerradoPor: 'Ana',
    })
    // The expected cash shown for the count excludes the closing withdrawal.
    expect(resumen.calculado.efectivo).toBe(260_000)
    expect(resumen.movimientos).toEqual([
      expect.objectContaining({ tipo: 'retiro_cierre', monto: 159_000, motivo: 'cierre de turno' }),
    ])
    const tablas = (
      sqlite
        .prepare('select tabla, count(*) n from outbox group by tabla order by tabla')
        .all() as {
        tabla: string
        n: number
      }[]
    ).map((f) => `${f.tabla}=${f.n}`)
    expect(tablas).toEqual(['arqueos_caja=2', 'movimientos_caja=1', 'turnos=1'])
    const payload = JSON.parse(
      (
        sqlite.prepare("select payload from outbox where tabla = 'turnos'").get() as {
          payload: string
        }
      ).payload,
    ) as Record<string, unknown>
    expect(payload).toMatchObject({ estado: 'cerrado', efectivo_dejado: 100_000, version: 2 })

    // Final: closing again fails.
    await expect(
      cerrarTurno(db, actorCaj, { turnoId: t.id, declaracion: { efectivo: 0 }, efectivoDejado: 0 }),
    ).rejects.toThrow(/ya no está abierto/)
  })

  it('no deja más efectivo que el contado', async () => {
    const { db, actorCaj } = await escenario()
    const t = await abrirTurno(db, actorCaj, { montoInicial: 10_000 })
    await expect(
      cerrarTurno(db, actorCaj, {
        turnoId: t.id,
        declaracion: { efectivo: 10_000 },
        efectivoDejado: 10_001,
      }),
    ).rejects.toThrow(/más efectivo que el que contaste/)
  })

  it('no se cierra con una venta en curso', async () => {
    const { db, actorCaj } = await escenario()
    const t = await abrirTurno(db, actorCaj, { montoInicial: 0 })
    const r = await buscarParaVenta(db, actorCaj.sedeId, '7790895000997', CONFIG_BALANZA_DEFAULT)
    if (r.tipo !== 'producto') throw new Error(r.tipo)
    await guardarCarrito(db, actorCaj, agregarItem(CARRITO_VACIO, r.producto, 1000, newId).carrito)
    await expect(
      cerrarTurno(db, actorCaj, { turnoId: t.id, declaracion: { efectivo: 0 }, efectivoDejado: 0 }),
    ).rejects.toThrow(/venta en curso/)
  })

  it('cierre forzado: encargado directo; cajero con PIN; queda el evento', async () => {
    const { db, sqlite, pins, actor, actorCaj, actorEnc, encargado } = await escenario()
    const t1 = await abrirTurno(db, actorCaj, { montoInicial: 50_000 })
    const r = await cerrarTurno(db, actorEnc, {
      turnoId: t1.id,
      declaracion: { efectivo: 50_000 },
      efectivoDejado: 50_000,
    })
    expect(r.forzado).toBe(true)
    expect(
      sqlite
        .prepare(
          "select perfil_id, autorizado_por, turno_id, detalle from eventos_seguridad where tipo = 'turno_cierre_forzado'",
        )
        .get(),
    ).toEqual({
      perfil_id: encargado.id,
      autorizado_por: null,
      turno_id: t1.id,
      detalle: expect.stringContaining('"duenio_turno":"Ana"'),
    })
    expect((await resumenTurno(db, t1.id)).turno).toMatchObject({
      cierreForzado: true,
      cerradoPor: 'Beto',
      duenio: 'Ana',
    })

    // A second cajero finds the encargado's shift open: needs a PIN.
    const otro = await crearUsuario(db, pins, actor, {
      nombre: 'Caro',
      rol: 'cajero',
      sedes: [actor.sedeId],
      pin: '5917',
      pinConfirmacion: '5917',
    })
    const actorOtro = { ...actor, perfilId: otro.id }
    const t2 = await abrirTurno(db, actorEnc, { montoInicial: 50_000 })
    const cierre = { turnoId: t2.id, declaracion: { efectivo: 50_000 }, efectivoDejado: 0 }
    await expect(cerrarTurno(db, actorOtro, cierre)).rejects.toThrow(/necesita autorización/)
    await expect(cerrarTurno(db, actorOtro, { ...cierre, autorizadoPor: otro.id })).rejects.toThrow(
      /Quien autorizó no tiene permiso/,
    )
    await cerrarTurno(db, actorOtro, { ...cierre, autorizadoPor: encargado.id })
    expect((await resumenTurno(db, t2.id)).turno).toMatchObject({
      cierreForzado: true,
      cerradoPor: 'Caro',
      autorizadoCierrePor: 'Beto',
    })
  })
})

describe('resúmenes y reportes', () => {
  it('cuenta ventas, medios, ítems quitados y eventos por turno; Z diario y filtro por empleado', async () => {
    const { db, actor, actorCaj, actorEnc, vender } = await escenario()
    const t1 = await abrirTurno(db, actorCaj, { montoInicial: 0 }, T(11))
    await vender(actorCaj, 2)
    await vender(actorCaj, 1, 'debito')
    const r = await buscarParaVenta(db, actorCaj.sedeId, '7790895000997', CONFIG_BALANZA_DEFAULT)
    if (r.tipo !== 'producto') throw new Error(r.tipo)
    const item = agregarItem(CARRITO_VACIO, r.producto, 3000, newId).carrito.items[0]
    if (!item) throw new Error('sin item')
    await registrarItemQuitado(db, actorCaj, item)
    await cerrarTurno(
      db,
      actorCaj,
      {
        turnoId: t1.id,
        declaracion: { efectivo: 160_000 },
        efectivoDejado: 0,
      },
      T(14),
    )
    const t2 = await abrirTurno(db, actorEnc, { montoInicial: 0 }, T(15))
    await vender(actorEnc, 1, 'efectivo', T(16))

    const desde = T(0).toISOString()
    const hasta = T(24).toISOString()
    const filas = await listarTurnos(db, actor, { desde, hasta })
    expect(filas.map((f) => f.turno.duenio)).toEqual(['Beto', 'Ana'])
    const ana = filas[1]
    expect(ana).toMatchObject({
      ventas: { cantidad: 2, total: 240_000, descuentos: 0 },
      cobrosPorMedio: { efectivo: 160_000, debito: 80_000 },
      retiros: 160_000,
      contadores: { itemsQuitados: { cantidad: 1, monto: 240_000 } },
    })
    expect(
      await listarTurnos(db, actor, { desde, hasta, perfilId: actorEnc.perfilId }),
    ).toHaveLength(1)
    await expect(listarTurnos(db, actorCaj, { desde, hasta })).rejects.toThrow(/permiso/)

    expect((await eventosDeTurno(db, actor, t1.id)).map((e) => e.tipo)).toEqual(['item_quitado'])
    const z = await zDiario(db, actor, desde, hasta)
    expect(z.map((x) => [x.turno.numero, x.ventas.total])).toEqual([
      [1, 240_000],
      [2, 80_000],
    ])
    expect(z[1]?.turno.id).toBe(t2.id)
  })
})
