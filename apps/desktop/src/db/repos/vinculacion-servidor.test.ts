import { describe, expect, it } from 'vitest'
import { createTestDb } from '../testing'
import { cajaLocal, crearComercioInicial } from './comercio'
import { leerConfig } from './config'
import { DATOS_SETUP, fakePins } from './testing'
import {
  aplicarVinculacion,
  baseLocalVacia,
  type RespuestaVinculacion,
} from './vinculacion-servidor'

const T = '2026-12-21T12:00:00.000Z'
const meta = { createdAt: T, updatedAt: T, version: 1 }
const fiscalVacio = {
  razonSocial: null,
  cuit: null,
  condicionIva: null,
  inicioActividades: null,
  puntoVenta: null,
}

const RESPUESTA: RespuestaVinculacion = {
  sedeId: 's-med',
  cajaId: 'k-med-1',
  descarga: {
    comercio: {
      id: 'c1',
      razonSocial: 'Kiosco Uno',
      cuit: null,
      condicionIva: null,
      domicilio: null,
      inicioActividades: null,
      puntoVenta: null,
      ...meta,
    },
    sedes: [
      {
        id: 's-med',
        nombre: 'Medrano',
        codigo: 'MED',
        domicilio: 'Medrano 951',
        activa: true,
        ...fiscalVacio,
        razonSocial: 'Medrano SRL',
        cuit: '20111111112',
        condicionIva: 'responsable_inscripto',
        ...meta,
      },
      {
        id: 's-cam',
        nombre: 'Campus',
        codigo: 'CAM',
        domicilio: null,
        activa: true,
        ...fiscalVacio,
        ...meta,
      },
    ],
    cajas: [
      {
        id: 'k-med-1',
        sedeId: 's-med',
        nombre: 'Caja 1',
        numero: 1,
        versionApp: '0.4.0',
        ultimoSync: null,
        ...meta,
      },
      {
        id: 'k-cam-1',
        sedeId: 's-cam',
        nombre: 'Caja 1',
        numero: 1,
        versionApp: null,
        ultimoSync: null,
        ...meta,
      },
    ],
    perfiles: [
      { id: 'p-admin', nombre: 'Admin', rol: 'admin', pinHash: '$2b$10$x', activo: true, ...meta },
      { id: 'p-caj', nombre: 'Cajera', rol: 'cajero', pinHash: '$2b$10$y', activo: true, ...meta },
    ],
    perfilSedes: [{ id: 'ps1', perfilId: 'p-caj', sedeId: 's-med', ...meta }],
  },
}

const contar = (sqlite: ReturnType<typeof createTestDb>['sqlite'], tabla: string) =>
  (sqlite.prepare(`select count(*) as n from ${tabla}`).get() as { n: number }).n

describe('vincular esta PC (descarga del servidor)', () => {
  it('escribe comercio, sedes, cajas, usuarios y la vinculación, sin outbox', async () => {
    const { db, sqlite } = createTestDb()
    expect(await baseLocalVacia(db)).toBe(true)
    const caja = await aplicarVinculacion(db, RESPUESTA)
    expect(caja).toEqual({
      id: 'k-med-1',
      nombre: 'Caja 1',
      numero: 1,
      sede: { id: 's-med', nombre: 'Medrano', codigo: 'MED' },
    })
    expect(await cajaLocal(db)).toEqual(caja)
    expect(contar(sqlite, 'sedes')).toBe(2)
    expect(contar(sqlite, 'cajas')).toBe(2)
    expect(contar(sqlite, 'perfiles')).toBe(2)
    expect(contar(sqlite, 'perfil_sedes')).toBe(1)
    expect(contar(sqlite, 'pin_estado')).toBe(1)
    expect(contar(sqlite, 'outbox')).toBe(0)
    expect(
      sqlite.prepare("select cuit, condicion_iva from sedes where id = 's-med'").get(),
    ).toEqual({
      cuit: '20111111112',
      condicion_iva: 'responsable_inscripto',
    })
    expect(await leerConfig(db)).toBeTruthy()
    expect(await baseLocalVacia(db)).toBe(false)
  })

  it('no pisa una base con datos locales', async () => {
    const { db, sqlite } = createTestDb()
    await crearComercioInicial(db, fakePins(sqlite), DATOS_SETUP)
    await expect(aplicarVinculacion(db, RESPUESTA)).rejects.toThrow(/datos locales/)
  })

  it('rechaza una respuesta sin la caja vinculada', async () => {
    const { db } = createTestDb()
    await expect(aplicarVinculacion(db, { ...RESPUESTA, cajaId: 'otra' })).rejects.toThrow(
      /no incluye la caja/,
    )
  })
})
