import { newId, type TipoComprobante } from '@kiosco/shared'
import { eq } from 'drizzle-orm'
import forge from 'node-forge'
import { randomBytes } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { crearDbPrueba } from '../../../db/testing'
import {
  arcaCertificados,
  arcaTokens,
  cajas,
  comercios,
  comprobantes,
  perfiles,
  sedes,
  turnos,
  ventaItems,
  ventaPagos,
  ventas,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import { ArcaError } from './soap'
import {
  crearComprobantesPendientes,
  eliminarCertificado,
  guardarCertificado,
  listarCertificados,
  procesarPendientes,
  type ClienteArca,
} from './facturacion'
import type { SolicitudCae } from './wsfe'
import { comprobanteParaCaja, facturarVenta } from './caja'
import { procesarPull } from '../sync/pull'
import {
  cambiarAmbiente,
  cambiarFacturacionSede,
  estadoFacturacion,
  reintentarComprobante,
} from '../panel/facturacion'

const CUIT = '20123456786'
const clave = randomBytes(32)
let db: DbLike
let comercioId = ''
let sedeId = ''
let cajaId = ''
let turnoId = ''
let perfilId = ''
let certPem = ''
let keyPem = ''
let numeroVenta = 0

/** Self-signed certificate like ARCA's (CUIT in the subject's serialNumber). */
function certificado(cuit: string, dias = 365) {
  const keys = forge.pki.rsa.generateKeyPair(1024)
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = '01'
  cert.validity.notBefore = new Date(Date.now() - 86_400_000)
  cert.validity.notAfter = new Date(Date.now() + dias * 86_400_000)
  const attrs = [
    { name: 'commonName', value: 'kiosco' },
    { name: 'serialNumber', value: `CUIT ${cuit}` },
  ]
  cert.setSubject(attrs)
  cert.setIssuer(attrs)
  cert.sign(keys.privateKey, forge.md.sha256.create())
  return {
    certPem: forge.pki.certificateToPem(cert),
    keyPem: forge.pki.privateKeyToPem(keys.privateKey),
  }
}

/**
 * ARCA in memory: numbering per (pv, tipo), what it authorized, and switches to fail the
 * next request before or after it records the voucher (a timeout either way).
 */
function arcaFalso() {
  const emitidos = new Map<
    string,
    { numero: number; total: number; fecha: string; cae: string }[]
  >()
  const clave = (pv: number, t: number) => `${pv}-${t}`
  const estado = {
    logins: 0,
    solicitudes: [] as SolicitudCae[],
    cortarAntes: false,
    cortarDespues: false,
    rechazar: false,
    loginError: null as ArcaError | null,
  }
  const cliente: ClienteArca = {
    async login() {
      estado.logins++
      if (estado.loginError) throw estado.loginError
      return {
        token: 'tk',
        sign: 'sg',
        expiracion: new Date(Date.now() + 12 * 3_600_000).toISOString(),
      }
    },
    async ultimo(_a, _c, pv, tipo) {
      const l = emitidos.get(clave(pv, tipo)) ?? []
      return l.at(-1)?.numero ?? 0
    },
    async solicitar(_a, _c, s) {
      estado.solicitudes.push(s)
      if (estado.cortarAntes) {
        estado.cortarAntes = false
        throw new Error('timeout')
      }
      const l = emitidos.get(clave(s.puntoVenta, s.tipo)) ?? []
      if (s.numero !== (l.at(-1)?.numero ?? 0) + 1) {
        throw new ArcaError('10016: El número no es el próximo', '10016')
      }
      if (estado.rechazar) {
        estado.rechazar = false
        return { aprobado: false, observaciones: ['10048: importe inválido'] }
      }
      const cae = `7${String(s.numero).padStart(13, '0')}`
      l.push({ numero: s.numero, total: s.total, fecha: s.fecha, cae })
      emitidos.set(clave(s.puntoVenta, s.tipo), l)
      if (estado.cortarDespues) {
        estado.cortarDespues = false
        throw new Error('socket hang up')
      }
      return { aprobado: true, cae, vencimiento: '20270103', observaciones: [] }
    },
    async consultar(_a, _c, pv, tipo, numero) {
      const e = (emitidos.get(clave(pv, tipo)) ?? []).find((x) => x.numero === numero)
      if (!e) throw new ArcaError('602: No existe el comprobante', '602')
      return { fecha: e.fecha, total: e.total, iva: 0, cae: e.cae, caeVencimiento: '20270103' }
    },
    async puntos() {
      return []
    },
    async padron() {
      return { razonSocial: null, condicionIva: null, inicioActividades: null }
    },
  }
  return {
    cliente,
    estado,
    emitidos: (pv: number, t: TipoComprobante) => emitidos.get(clave(pv, t)) ?? [],
  }
}

async function venta(
  fecha: Date,
  items: [number, number][],
  descuento = 0,
  // A non-cash payment by default: a cash-only sale isn't invoiced (it prints a comanda).
  medio: 'efectivo' | 'debito' | 'credito' | 'transferencia' | 'vale' = 'debito',
) {
  const id = newId()
  const subtotal = items.reduce((a, [s]) => a + s, 0)
  const total = subtotal - descuento
  await db.insert(ventas).values({
    id,
    comercioId,
    sedeId,
    cajaId,
    turnoId,
    perfilId,
    numero: ++numeroVenta,
    fecha,
    subtotal,
    descuento,
    total,
    createdAt: fecha,
    updatedAt: fecha,
  })
  await db
    .insert(ventaPagos)
    .values({ id: newId(), comercioId, ventaId: id, medio, monto: total, createdAt: fecha })
  await db.insert(ventaItems).values(
    items.map(([s, bps], i) => ({
      id: newId(),
      comercioId,
      ventaId: id,
      descripcion: `Item ${i}`,
      cantidad: 1000,
      unidadVenta: 'unidad' as const,
      precioUnitario: s,
      alicuotaIvaBps: bps,
      subtotal: s,
      orden: i,
      createdAt: fecha,
    })),
  )
  return id
}

const comprobanteDe = async (ventaId: string) =>
  db.select().from(comprobantes).where(eq(comprobantes.ventaId, ventaId))

beforeAll(async () => {
  ;({ db } = await crearDbPrueba())
  const [c] = await db
    .insert(comercios)
    .values({
      razonSocial: 'Buffet SRL',
      cuit: CUIT,
      condicionIva: 'responsable_inscripto',
      inicioActividades: '2014-03-28',
    })
    .returning()
  comercioId = c!.id
  const [s] = await db
    .insert(sedes)
    .values({
      comercioId,
      nombre: 'Campus',
      codigo: 'CAM',
      puntoVenta: 6,
      facturacionDesde: new Date('2026-12-24T10:00:00Z'),
    })
    .returning()
  sedeId = s!.id
  const [k] = await db
    .insert(cajas)
    .values({ comercioId, sedeId, nombre: 'Caja 1', numero: 1 })
    .returning()
  cajaId = k!.id
  const [p] = await db
    .insert(perfiles)
    .values({ comercioId, nombre: 'Dueño', rol: 'duenio', email: 'd@b.com' })
    .returning()
  perfilId = p!.id
  turnoId = newId()
  await db.insert(turnos).values({
    id: turnoId,
    comercioId,
    sedeId,
    cajaId,
    numero: 1,
    perfilId,
    abiertoEn: new Date('2026-12-24T09:00:00Z'),
  })
  ;({ certPem, keyPem } = certificado(CUIT))
}, 60_000)

describe('certificados', () => {
  it('guarda el par con la clave cifrada y el CUIT del certificado', async () => {
    const otro = certificado(CUIT)
    await expect(
      guardarCertificado(
        db,
        { comercioId, perfilId },
        { certPem, keyPem: otro.keyPem, ambiente: 'homologacion' },
        clave,
      ),
    ).rejects.toMatchObject({ code: 'clave_no_coincide' })
    const r = await guardarCertificado(
      db,
      { comercioId, perfilId },
      { certPem, keyPem, ambiente: 'homologacion' },
      clave,
    )
    expect(r.cuit).toBe(CUIT)
    const [fila] = await db.select().from(arcaCertificados)
    expect(fila?.keyCifrada.startsWith('v1.')).toBe(true)
    expect(fila?.keyCifrada).not.toContain('PRIVATE KEY')
  })

  it('rechaza un certificado vencido', async () => {
    const v = certificado(CUIT, -1)
    await expect(
      guardarCertificado(db, { comercioId, perfilId }, { ...v, ambiente: 'homologacion' }, clave),
    ).rejects.toMatchObject({ code: 'certificado_vencido' })
  })

  it('elimina un certificado cargado', async () => {
    const OTRO_CUIT = '30714415749'
    const c = certificado(OTRO_CUIT)
    await guardarCertificado(
      db,
      { comercioId, perfilId },
      { ...c, ambiente: 'homologacion' },
      clave,
    )
    expect((await listarCertificados(db, comercioId)).some((x) => x.cuit === OTRO_CUIT)).toBe(true)
    await eliminarCertificado(db, comercioId, OTRO_CUIT, 'homologacion')
    expect((await listarCertificados(db, comercioId)).some((x) => x.cuit === OTRO_CUIT)).toBe(false)
    await expect(
      eliminarCertificado(db, comercioId, OTRO_CUIT, 'homologacion'),
    ).rejects.toMatchObject({ status: 404 })
  })
})

describe('facturación', () => {
  const arca = arcaFalso()
  let t = new Date('2026-12-24T12:00:00Z').getTime()
  /** Each run a bit later (retries wait at least a minute). */
  const correr = () => {
    t += 15 * 60_000
    return procesarPendientes(db, arca.cliente, clave, comercioId, { ahora: new Date(t) })
  }

  it('factura B en orden, con el desglose de IVA, y reusa el ticket de acceso', async () => {
    const antes = await venta(new Date('2026-12-24T09:30:00Z'), [[121_00, 2100]])
    const v1 = await venta(new Date('2026-12-24T11:00:00Z'), [
      [121_00, 2100],
      [110_50, 1050],
    ])
    const v2 = await venta(new Date('2026-12-24T11:05:00Z'), [[50_00, 2100]])
    expect(await correr()).toBe(2)
    expect(await comprobanteDe(antes)).toEqual([]) // before the sede started invoicing
    const [c1] = await comprobanteDe(v1)
    const [c2] = await comprobanteDe(v2)
    expect(c1).toMatchObject({ tipo: 6, puntoVenta: 6, numero: 1, estado: 'autorizado' })
    expect(c1).toMatchObject({ fecha: '2026-12-24', neto: 200_00, iva: 31_50, total: 231_50 })
    expect(c2).toMatchObject({ numero: 2, estado: 'autorizado', caeVencimiento: '2027-01-03' })
    expect(arca.estado.solicitudes[0]?.alicuotas).toHaveLength(2)
    await correr()
    expect(arca.estado.logins).toBe(1)
  })

  it('cortado después de que ARCA lo autorizó: lo consulta y no lo pide de nuevo', async () => {
    const v = await venta(new Date('2026-12-24T12:10:00Z'), [[10_00, 2100]])
    arca.estado.cortarDespues = true
    await correr()
    expect((await comprobanteDe(v))[0]).toMatchObject({ estado: 'en_proceso', numero: 3 })
    const pedidos = arca.estado.solicitudes.length
    await correr()
    expect((await comprobanteDe(v))[0]).toMatchObject({ estado: 'autorizado', numero: 3 })
    expect(arca.estado.solicitudes.length).toBe(pedidos) // consulted, not requested again
    expect(arca.emitidos(6, 6).map((e) => e.numero)).toEqual([1, 2, 3])
  })

  it('cortado antes de llegar a ARCA: lo pide de nuevo con el mismo número', async () => {
    const v = await venta(new Date('2026-12-24T12:20:00Z'), [[10_00, 2100]])
    arca.estado.cortarAntes = true
    await correr()
    expect((await comprobanteDe(v))[0]).toMatchObject({ estado: 'en_proceso', numero: 4 })
    await correr()
    expect((await comprobanteDe(v))[0]).toMatchObject({ estado: 'autorizado', numero: 4 })
    expect(arca.emitidos(6, 6).map((e) => e.numero)).toEqual([1, 2, 3, 4])
  })

  it('un rechazo no consume el número', async () => {
    const v = await venta(new Date('2026-12-24T12:30:00Z'), [[10_00, 2100]])
    const w = await venta(new Date('2026-12-24T12:31:00Z'), [[10_00, 2100]])
    arca.estado.rechazar = true
    await correr()
    expect((await comprobanteDe(v))[0]).toMatchObject({
      estado: 'rechazado',
      numero: null,
      observaciones: '10048: importe inválido',
    })
    expect((await comprobanteDe(w))[0]).toMatchObject({ estado: 'autorizado', numero: 5 })
  })

  it('una venta anulada: nota de crédito de su factura; si no se facturó, no sale nada', async () => {
    const [f1] = await db.select().from(comprobantes).where(eq(comprobantes.numero, 1))
    await db.update(ventas).set({ estado: 'anulada' }).where(eq(ventas.id, f1!.ventaId))
    const sinFacturar = await venta(new Date('2026-12-24T12:40:00Z'), [[10_00, 2100]])
    await crearComprobantesPendientes(db, comercioId) // pending, not requested yet
    await db.update(ventas).set({ estado: 'anulada' }).where(eq(ventas.id, sinFacturar))
    await correr()
    const nc = (await comprobanteDe(f1!.ventaId)).find((c) => c.asociadoId)
    expect(nc).toMatchObject({ tipo: 8, numero: 1, estado: 'autorizado', total: 231_50 })
    expect(arca.estado.solicitudes.at(-1)?.asociado).toMatchObject({ tipo: 6, numero: 1 })
    expect((await comprobanteDe(sinFacturar))[0]).toMatchObject({ estado: 'rechazado' })
  })

  it('si ARCA dice que el certificado ya tiene un ticket (sistema viejo), avisa y espera', async () => {
    await db.delete(arcaTokens)
    arca.estado.loginError = new ArcaError(
      'El CEE ya posee un TA valido',
      'coe.alreadyAuthenticated',
    )
    const v = await venta(new Date('2026-12-24T13:00:00Z'), [[10_00, 2100]])
    await correr()
    arca.estado.loginError = null
    const [c] = await comprobanteDe(v)
    expect(c?.estado).toBe('pendiente')
    expect(c?.observaciones).toMatch(/sistema anterior/)
    expect(c?.proximoIntento).not.toBeNull()
  })

  it('una venta de días atrás sale con la fecha mínima que acepta ARCA', async () => {
    const v = await venta(new Date('2026-12-25T15:00:00Z'), [[10_00, 2100]])
    t = new Date('2027-01-05T12:00:00Z').getTime()
    await correr()
    expect((await comprobanteDe(v))[0]).toMatchObject({ estado: 'autorizado', fecha: '2026-12-31' })
  })
})

describe('panel y caja', () => {
  it('facturarVenta factura en el momento solo ventas de esa caja', async () => {
    const arca = arcaFalso()
    // Align the fake with the numbers the server already used for these sequences.
    const ultimo = async (tipo: number) =>
      Math.max(
        0,
        ...(await db.select().from(comprobantes).where(eq(comprobantes.tipo, tipo))).map(
          (c) => c.numero ?? 0,
        ),
      )
    const max = await ultimo(6)
    for (const [tipo, hasta] of [
      [6, max],
      [8, await ultimo(8)],
    ] as const) {
      for (let n = 1; n <= hasta; n++) {
        await arca.cliente.solicitar(
          'homologacion',
          { cuit: CUIT, ticket: { token: '', sign: '', expiracion: '' } },
          { puntoVenta: 6, tipo, numero: n, fecha: '20270105', total: 1, iva: 0 },
        )
      }
    }
    const caja = { dispositivoId: newId(), comercioId, sedeId, cajaId }
    const v = await venta(new Date('2027-01-05T13:00:00Z'), [[99_00, 2100]])
    const [c] = await facturarVenta(
      db,
      arca.cliente,
      clave,
      caja,
      v,
      new Date('2027-01-05T13:00:05Z'),
    )
    expect(c).toMatchObject({ estado: 'autorizado', numero: max + 1 })
    expect(comprobanteParaCaja(c!)).toMatchObject({
      venta_id: v,
      estado: 'autorizado',
      ambiente: 'homologacion',
    })
    expect(await facturarVenta(db, arca.cliente, clave, { ...caja, cajaId: newId() }, v)).toEqual(
      [],
    )
    // Cancelled afterwards: the same call brings its credit note.
    await db.update(ventas).set({ estado: 'anulada' }).where(eq(ventas.id, v))
    const cs = await facturarVenta(
      db,
      arca.cliente,
      clave,
      caja,
      v,
      new Date('2027-01-05T13:10:00Z'),
    )
    expect(cs.map((x) => [x.tipo, x.estado])).toEqual([
      [6, 'autorizado'],
      [8, 'autorizado'],
    ])
  })

  it('el pull baja los comprobantes de la sede de la caja', async () => {
    const caja = { dispositivoId: newId(), comercioId, sedeId, cajaId }
    let cursor: string | null = null
    const filas: Record<string, unknown>[] = []
    for (;;) {
      const r = await procesarPull(db, caja, cursor)
      filas.push(...(r.cambios.comprobantes ?? []))
      cursor = r.cursor
      if (r.completo) break
    }
    expect(filas.length).toBeGreaterThan(0)
    expect(filas[0]).not.toHaveProperty('intentos')
    expect(filas[0]).not.toHaveProperty('comercio_id')
  })

  it('activar una sede exige datos fiscales y certificado; el ambiente no cambia con pendientes', async () => {
    const actor = { comercioId, perfilId }
    const [otra] = await db
      .insert(sedes)
      .values({ comercioId, nombre: 'Medrano', codigo: 'MED' })
      .returning()
    await expect(cambiarFacturacionSede(db, actor, otra!.id, true)).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/punto de venta/),
    })
    await db.update(sedes).set({ puntoVenta: 7 }).where(eq(sedes.id, otra!.id))
    await cambiarFacturacionSede(db, actor, otra!.id, true)
    await db.update(comercios).set({ ambiente: 'produccion' }).where(eq(comercios.id, comercioId))
    await expect(cambiarFacturacionSede(db, actor, otra!.id, true)).rejects.toMatchObject({
      message: expect.stringMatching(/certificado de producción/),
    })
    await db.update(comercios).set({ ambiente: 'homologacion' }).where(eq(comercios.id, comercioId))

    const v = await venta(new Date('2027-01-05T14:00:00Z'), [[10_00, 2100]])
    await crearComprobantesPendientes(db, comercioId, [v])
    await expect(cambiarAmbiente(db, actor, 'produccion')).rejects.toMatchObject({ status: 409 })
    const e = await estadoFacturacion(db, comercioId)
    expect(e.conteo.pendientes).toBeGreaterThan(0)
    expect(e.sedes.find((s) => s.nombre === 'Medrano')?.faltan).toEqual([])
  })

  it('reintentar: solo rechazados y no si la venta se anuló', async () => {
    const actor = { comercioId, perfilId }
    const [r] = await db
      .select()
      .from(comprobantes)
      .where(eq(comprobantes.observaciones, '10048: importe inválido'))
    await reintentarComprobante(db, actor, r!.id)
    expect(
      (await db.select().from(comprobantes).where(eq(comprobantes.id, r!.id)))[0]?.estado,
    ).toBe('pendiente')
    await expect(reintentarComprobante(db, actor, r!.id)).rejects.toMatchObject({ status: 409 })
    const [anulada] = await db
      .select()
      .from(comprobantes)
      .where(eq(comprobantes.observaciones, 'La venta se anuló antes de facturarse'))
    await expect(reintentarComprobante(db, actor, anulada!.id)).rejects.toMatchObject({
      code: 'venta_anulada',
    })
  })

  it('una venta pagada solo en efectivo no genera comprobante (sale comanda, no ARCA)', async () => {
    const efectivo = await venta(new Date('2027-01-06T14:00:00Z'), [[10_00, 2100]], 0, 'efectivo')
    const debito = await venta(new Date('2027-01-06T14:01:00Z'), [[10_00, 2100]], 0, 'debito')
    await crearComprobantesPendientes(db, comercioId)
    expect(await comprobanteDe(efectivo)).toHaveLength(0)
    expect(await comprobanteDe(debito)).toHaveLength(1)
  })

  it('un vale (fiado, se cobra otro día) no genera comprobante: queda fuera de ARCA', async () => {
    const vale = await venta(new Date('2027-01-06T15:00:00Z'), [[10_00, 2100]], 0, 'vale')
    await crearComprobantesPendientes(db, comercioId)
    expect(await comprobanteDe(vale)).toHaveLength(0)
  })
})
