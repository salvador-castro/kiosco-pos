import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { crearDbPrueba } from '../../../db/testing'
import { cajas, comercios, eventosPanel, perfiles, perfilSedes, sedes } from '../db/schema'
import type { DbLike } from '../db/tipo'
import { hashToken } from '../tokens'
import type { Contexto } from './sesion'
import { desvincularCaja, listarSedes } from './sedes'
import {
  buscarDispositivo,
  estadoColaDeQuery,
  guardarEstadoCola,
  versionDeUserAgent,
  vincularCaja,
} from './vincular'

let db: DbLike
const ctx: Contexto = { ip: null, userAgent: 'test', ahora: new Date('2026-12-21T12:00:00Z') }
const ids = { comercio: '', otro: '', med: '', cam: '', caja1: '', cajaOtro: '', admin: '' }

beforeAll(async () => {
  ;({ db } = await crearDbPrueba())
  const [c, o] = await db
    .insert(comercios)
    .values([{ razonSocial: 'Uno' }, { razonSocial: 'Otro' }])
    .returning({ id: comercios.id })
  ids.comercio = c!.id
  ids.otro = o!.id
  const [med, cam, ajena] = await db
    .insert(sedes)
    .values([
      {
        comercioId: ids.comercio,
        nombre: 'Medrano',
        codigo: 'MED',
        cuit: '20111111112',
        razonSocial: 'Medrano SRL',
        condicionIva: 'responsable_inscripto',
      },
      { comercioId: ids.comercio, nombre: 'Campus', codigo: 'CAM' },
      { comercioId: ids.otro, nombre: 'Ajena', codigo: 'AJE' },
    ])
    .returning({ id: sedes.id })
  ids.med = med!.id
  ids.cam = cam!.id
  const [k1, , kOtro] = await db
    .insert(cajas)
    .values([
      { comercioId: ids.comercio, sedeId: ids.med, nombre: 'Caja 1', numero: 1 },
      { comercioId: ids.comercio, sedeId: ids.cam, nombre: 'Caja 1', numero: 1 },
      { comercioId: ids.otro, sedeId: ajena!.id, nombre: 'Caja 1', numero: 1 },
    ])
    .returning({ id: cajas.id })
  ids.caja1 = k1!.id
  ids.cajaOtro = kOtro!.id
  const p = await db
    .insert(perfiles)
    .values([
      {
        comercioId: ids.comercio,
        email: 'admin@uno.com',
        nombre: 'Admin',
        rol: 'admin',
        pinHash: '$2b$10$admin',
      },
      { comercioId: ids.comercio, email: 'duenio@uno.com', nombre: 'Dueño sin PIN', rol: 'duenio' },
      { comercioId: ids.comercio, nombre: 'Cajera Medrano', rol: 'cajero', pinHash: '$2b$10$cm' },
      { comercioId: ids.comercio, nombre: 'Cajero Campus', rol: 'cajero', pinHash: '$2b$10$cc' },
      { comercioId: ids.otro, nombre: 'Ajeno', rol: 'admin', pinHash: '$2b$10$aj' },
    ])
    .returning({ id: perfiles.id })
  ids.admin = p[0]!.id
  await db.insert(perfilSedes).values([
    { comercioId: ids.comercio, perfilId: p[2]!.id, sedeId: ids.med },
    { comercioId: ids.comercio, perfilId: p[3]!.id, sedeId: ids.cam },
  ])
}, 30_000)

const actor = () => ({ comercioId: ids.comercio, perfilId: ids.admin })
const datos = (extra = {}) => ({
  cajaId: ids.caja1,
  reemplazar: false,
  nombreEquipo: 'PC-MED',
  versionApp: '0.4.0',
  ...extra,
})

describe('vincular esta PC', () => {
  it('devuelve el token y la descarga de la sede: comercio, sedes, cajas y usuarios con PIN', async () => {
    const r = await vincularCaja(db, actor(), datos(), ctx)
    expect(r.token).toHaveLength(43)
    expect(r.sedeId).toBe(ids.med)
    expect(await buscarDispositivo(db, hashToken(r.token))).toMatchObject({
      cajaId: ids.caja1,
      sedeId: ids.med,
      comercioId: ids.comercio,
    })
    const d = r.descarga
    expect(d.comercio.razonSocial).toBe('Uno')
    expect(d.sedes.map((s) => s.codigo).sort()).toEqual(['CAM', 'MED'])
    expect(d.sedes.find((s) => s.codigo === 'MED')).toMatchObject({
      cuit: '20111111112',
      condicionIva: 'responsable_inscripto',
    })
    expect(d.cajas).toHaveLength(2)
    // Admin + cajera of Medrano; not the cajero of Campus, nor the dueño without PIN, nor other comercios.
    expect(d.perfiles.map((p) => p.nombre).sort()).toEqual(['Admin', 'Cajera Medrano'])
    expect(d.perfilSedes).toHaveLength(1)
    expect(JSON.stringify(d)).not.toContain('@uno.com')
    const [k] = await db.select().from(cajas).where(eq(cajas.id, ids.caja1))
    expect(k!.versionApp).toBe('0.4.0')
  })

  it('una caja ocupada pide «Reemplazar PC», que revoca la PC anterior', async () => {
    const primera = await vincularCaja(
      db,
      actor(),
      datos({ cajaId: ids.caja1, reemplazar: true }),
      ctx,
    )
    await expect(vincularCaja(db, actor(), datos(), ctx)).rejects.toMatchObject({
      status: 409,
      code: 'caja_ocupada',
    })
    const segunda = await vincularCaja(db, actor(), datos({ reemplazar: true }), ctx)
    expect(await buscarDispositivo(db, hashToken(primera.token))).toBeNull()
    expect(await buscarDispositivo(db, hashToken(segunda.token))).not.toBeNull()
    const ev = await db
      .select()
      .from(eventosPanel)
      .where(eq(eventosPanel.tipo, 'caja_pc_reemplazada'))
    expect(ev.length).toBeGreaterThanOrEqual(1)
  })

  it('no vincula cajas de otro comercio', async () => {
    await expect(
      vincularCaja(db, actor(), datos({ cajaId: ids.cajaOtro }), ctx),
    ).rejects.toMatchObject({ status: 404 })
  })
})

describe('estado de la cola de la caja', () => {
  it('llega en la query del pull y el panel lo muestra en su caja', async () => {
    expect(estadoColaDeQuery(new URLSearchParams('cursor=x'))).toBeNull()
    const e = estadoColaDeQuery(
      new URLSearchParams(
        'cola=1&pendientes=3&con_error=1&ultimo_error=invalido%3A%20Ya%20existe&errores_pull=-2',
      ),
    )
    expect(e).toEqual({
      pendientes: 3,
      conError: 1,
      ultimoError: 'invalido: Ya existe',
      erroresPull: 0,
      ultimoErrorPull: null,
    })
    const r = await vincularCaja(db, actor(), datos({ reemplazar: true }), ctx)
    const d = await buscarDispositivo(db, hashToken(r.token))
    if (!d || !e) throw new Error('sin dispositivo')
    await guardarEstadoCola(db, d, e)
    await guardarEstadoCola(db, d, e) // unchanged: no write
    const caja = (await listarSedes(db, ids.comercio))
      .flatMap((x) => x.cajas)
      .find((c) => c.id === r.cajaId)
    expect(caja?.estadoCola).toEqual(e)
  })
})

describe('versión de la app', () => {
  it('sale del User-Agent de la caja', () => {
    expect(versionDeUserAgent('KioscoPOS/0.5.0')).toBe('0.5.0')
    expect(versionDeUserAgent('Mozilla/5.0')).toBeNull()
    expect(versionDeUserAgent(null)).toBeNull()
    expect(versionDeUserAgent('KioscoPOS/0.5.0 <script>')).toBeNull()
  })
})

describe('desvincular la PC de una caja', () => {
  it('revoca el dispositivo activo, lo muestra en el listado y libera la caja', async () => {
    await vincularCaja(db, actor(), datos({ reemplazar: true, nombreEquipo: 'CAMKIOSCO2' }), ctx)
    const antes = await listarSedes(db, ids.comercio)
    const cajaAntes = antes.flatMap((s) => s.cajas).find((c) => c.id === ids.caja1)
    expect(cajaAntes).toMatchObject({ pcVinculada: true, nombreEquipo: 'CAMKIOSCO2' })

    expect(await desvincularCaja(db, actor(), ids.caja1)).toBe(true)
    const despues = await listarSedes(db, ids.comercio)
    const cajaDespues = despues.flatMap((s) => s.cajas).find((c) => c.id === ids.caja1)
    expect(cajaDespues).toMatchObject({ pcVinculada: false, nombreEquipo: null })

    // Sin PC vinculada, desvincular otra vez no hace nada.
    expect(await desvincularCaja(db, actor(), ids.caja1)).toBe(false)
    const ev = await db
      .select()
      .from(eventosPanel)
      .where(eq(eventosPanel.tipo, 'caja_desvinculada'))
    expect(ev.at(-1)?.detalle).toMatchObject({ cajaId: ids.caja1, nombreEquipo: 'CAMKIOSCO2' })
  })
})
