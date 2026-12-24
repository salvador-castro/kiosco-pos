import { randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { Secret, TOTP } from 'otpauth'
import { beforeAll, describe, expect, it } from 'vitest'
import { crearDbPrueba } from '../../../db/testing'
import { hashPassword } from '../credenciales'
import { comercios, credenciales, eventosPanel, perfiles, sesiones } from '../db/schema'
import type { DbLike } from '../db/tipo'
import { hashToken } from '../tokens'
import {
  crearCaja,
  crearSede,
  editarCaja,
  editarDatosFiscales,
  editarSede,
  eliminarCaja,
  listarSedes,
} from './sedes'
import {
  BLOQUEO_MS,
  buscarSesion,
  cerrarSesion,
  enrolarMfa,
  iniciarSesion,
  verificarMfa,
  type Contexto,
} from './sesion'

let db: DbLike
const clave = randomBytes(32)
const T0 = new Date('2026-12-21T12:00:00.000Z')
const ctx = (ms = 0): Contexto => ({
  ip: '1.2.3.4',
  userAgent: 'test',
  ahora: new Date(T0.getTime() + ms),
})
const PASS = 'una-clave-larga-1'
let comercioId = ''
let otroComercioId = ''

async function usuario(
  email: string,
  rol: 'admin' | 'duenio' | 'encargado',
  comercio = comercioId,
) {
  const [p] = await db
    .insert(perfiles)
    .values({ comercioId: comercio, email, nombre: email, rol })
    .returning({ id: perfiles.id })
  await db.insert(credenciales).values({ perfilId: p!.id, passwordHash: await hashPassword(PASS) })
  return p!.id
}

const sesion = async (token: string, c = ctx()) =>
  (await buscarSesion(db, hashToken(token), c.ahora))!
const codigo = (secreto: string, c = ctx()) =>
  new TOTP({ secret: Secret.fromBase32(secreto) }).generate({ timestamp: c.ahora.getTime() })

beforeAll(async () => {
  ;({ db } = await crearDbPrueba())
  const creados = await db
    .insert(comercios)
    .values([{ razonSocial: 'Kiosco Uno' }, { razonSocial: 'Kiosco Dos' }])
    .returning({ id: comercios.id })
  comercioId = creados[0]!.id
  otroComercioId = creados[1]!.id
  await usuario('admin@uno.com', 'admin')
  await usuario('enc@uno.com', 'encargado')
  await usuario('bloq@uno.com', 'duenio')
}, 30_000)

describe('login del panel', () => {
  it('email desconocido o contraseña mala → mismo 401, queda auditado', async () => {
    await expect(
      iniciarSesion(db, { email: 'nadie@x.com', password: PASS }, ctx()),
    ).rejects.toMatchObject({
      status: 401,
      code: 'credenciales_invalidas',
    })
    await expect(
      iniciarSesion(db, { email: 'admin@uno.com', password: 'mala-mala-mala' }, ctx()),
    ).rejects.toMatchObject({ status: 401, code: 'credenciales_invalidas' })
    const ev = await db.select().from(eventosPanel).where(eq(eventosPanel.tipo, 'login_fallido'))
    expect(ev.length).toBeGreaterThanOrEqual(2)
    expect(JSON.stringify(ev)).not.toContain('mala-mala-mala')
  })

  it('el encargado no entra al panel', async () => {
    await expect(
      iniciarSesion(db, { email: 'enc@uno.com', password: PASS }, ctx()),
    ).rejects.toMatchObject({
      status: 403,
      code: 'sin_acceso',
    })
  })

  it('5 fallos seguidos bloquean 15 min, aun con la contraseña correcta', async () => {
    const intento = (password: string, ms = 0) =>
      iniciarSesion(db, { email: 'BLOQ@uno.com', password }, ctx(ms))
    for (let i = 0; i < 4; i++)
      await expect(intento('mala-mala-mala')).rejects.toMatchObject({ status: 401 })
    await expect(intento('mala-mala-mala')).rejects.toMatchObject({
      status: 429,
      code: 'bloqueado',
    })
    await expect(intento(PASS, 60_000)).rejects.toMatchObject({ status: 429 })
    await expect(intento(PASS, BLOQUEO_MS + 1)).resolves.toMatchObject({ paso: 'enrolar' })
  })

  it('flujo completo: login → enrolar → verificar → sesión con MFA; el código no se reusa', async () => {
    const login = await iniciarSesion(db, { email: 'Admin@Uno.com', password: PASS }, ctx())
    expect(login.paso).toBe('enrolar')
    const pre = await sesion(login.token)
    expect(pre).toMatchObject({ mfa: false, rol: 'admin', comercioId })

    const { secreto, uri } = await enrolarMfa(db, pre, clave, ctx())
    expect(uri).toContain('otpauth://totp/Kiosco%20POS:admin%40uno.com')
    const [cred] = await db
      .select()
      .from(credenciales)
      .where(eq(credenciales.perfilId, pre.perfilId))
    expect(cred!.totpSecreto).not.toContain(secreto) // encrypted at rest

    await expect(verificarMfa(db, pre, '000000', clave, ctx())).rejects.toMatchObject({
      code: 'codigo_invalido',
    })
    const ok = await verificarMfa(db, pre, codigo(secreto), clave, ctx())
    expect(ok.token).not.toBe(login.token)
    expect(await buscarSesion(db, hashToken(login.token), ctx().ahora)).toBeNull() // rotated
    expect(await sesion(ok.token)).toMatchObject({ mfa: true, perfilId: pre.perfilId })

    // Second login: verify (no enrol), and the same code can't be replayed.
    const login2 = await iniciarSesion(db, { email: 'admin@uno.com', password: PASS }, ctx(1000))
    expect(login2.paso).toBe('verificar')
    const pre2 = await sesion(login2.token, ctx(1000))
    await expect(enrolarMfa(db, pre2, clave, ctx(1000))).rejects.toMatchObject({ status: 409 })
    await expect(verificarMfa(db, pre2, codigo(secreto), clave, ctx(1000))).rejects.toMatchObject({
      code: 'codigo_invalido',
    })
    await expect(
      verificarMfa(db, pre2, codigo(secreto, ctx(60_000)), clave, ctx(60_000)),
    ).resolves.toHaveProperty('token')

    await cerrarSesion(db, await sesion(ok.token), ctx(2000))
    expect(await buscarSesion(db, hashToken(ok.token), ctx(3000).ahora)).toBeNull()
  })

  it('la sesión previa al MFA vence a los 10 minutos', async () => {
    const login = await iniciarSesion(db, { email: 'admin@uno.com', password: PASS }, ctx())
    expect(await buscarSesion(db, hashToken(login.token), ctx(11 * 60_000).ahora)).toBeNull()
    const [s] = await db
      .select()
      .from(sesiones)
      .where(eq(sesiones.tokenHash, hashToken(login.token)))
    expect(s!.tokenHash).not.toBe(login.token)
  })
})

describe('sedes y cajas', () => {
  it('crea sede y caja; rechaza duplicados con un mensaje claro', async () => {
    const a = { comercioId, perfilId: (await db.select().from(perfiles).limit(1))[0]!.id }
    const sede = {
      nombre: 'Medrano',
      codigo: 'MED',
      domicilio: null,
      razonSocial: null,
      cuit: null,
      condicionIva: null,
      inicioActividades: null,
      puntoVenta: null,
    }
    const { id } = await crearSede(db, a, sede)
    await expect(crearSede(db, a, { ...sede, nombre: 'Otra' })).rejects.toMatchObject({
      status: 409,
      message: 'El código MED ya lo usa otra sede',
    })
    await crearCaja(db, a, id, { nombre: 'Caja 1', numero: 1 })
    await expect(crearCaja(db, a, id, { nombre: 'Caja 2', numero: 1 })).rejects.toMatchObject({
      status: 409,
      message: 'La caja número 1 ya existe en esta sede',
    })
    const lista = await listarSedes(db, comercioId)
    expect(lista).toHaveLength(1)
    expect(lista[0]!.cajas).toEqual([
      expect.objectContaining({ nombre: 'Caja 1', pcVinculada: false }),
    ])
    expect(await listarSedes(db, otroComercioId)).toEqual([])
  })

  it('edita una sede y una caja, y elimina una caja sin PC', async () => {
    const a = { comercioId, perfilId: (await db.select().from(perfiles).limit(1))[0]!.id }
    const { id: sedeId } = await crearSede(db, a, {
      nombre: 'Flores',
      codigo: 'FLO',
      domicilio: null,
      razonSocial: null,
      cuit: null,
      condicionIva: null,
      inicioActividades: null,
      puntoVenta: null,
    })
    const { id: cajaId } = await crearCaja(db, a, sedeId, { nombre: 'Caja 1', numero: 1 })
    await editarSede(db, a, sedeId, {
      nombre: 'Flores Norte',
      codigo: 'FLN',
      domicilio: 'Rivadavia 1',
    })
    await editarCaja(db, a, cajaId, { nombre: 'Principal', numero: 2 })
    const sede = (await listarSedes(db, comercioId)).find((x) => x.id === sedeId)
    expect(sede).toMatchObject({ nombre: 'Flores Norte', codigo: 'FLN', domicilio: 'Rivadavia 1' })
    expect(sede!.cajas).toEqual([expect.objectContaining({ nombre: 'Principal', numero: 2 })])
    await eliminarCaja(db, a, cajaId)
    expect((await listarSedes(db, comercioId)).find((x) => x.id === sedeId)!.cajas).toEqual([])
    await expect(editarCaja(db, a, cajaId, { nombre: 'X', numero: 3 })).rejects.toMatchObject({
      status: 404,
    })
  })

  it('edita los datos fiscales de una sede (los tres van juntos)', async () => {
    const a = { comercioId, perfilId: (await db.select().from(perfiles).limit(1))[0]!.id }
    const { id } = await crearSede(db, a, {
      nombre: 'Belgrano',
      codigo: 'BEL',
      domicilio: null,
      razonSocial: null,
      cuit: null,
      condicionIva: null,
      inicioActividades: null,
      puntoVenta: null,
    })
    await editarDatosFiscales(db, a, id, {
      razonSocial: 'Kiosco SRL',
      cuit: '30710000001',
      condicionIva: 'responsable_inscripto',
      inicioActividades: '2020-01-01',
      puntoVenta: 3,
    })
    const sede = (await listarSedes(db, comercioId)).find((x) => x.id === id)
    expect(sede).toMatchObject({
      razonSocial: 'Kiosco SRL',
      cuit: '30710000001',
      condicionIva: 'responsable_inscripto',
      inicioActividades: '2020-01-01',
      puntoVenta: 3,
    })
  })

  it('no edita sedes de otro comercio', async () => {
    const ajena = (await listarSedes(db, comercioId))[0]!
    await expect(
      editarSede(db, { comercioId: otroComercioId, perfilId: 'x' }, ajena.id, {
        nombre: 'Hack',
        codigo: 'HCK',
        domicilio: null,
      }),
    ).rejects.toMatchObject({ status: 404 })
  })

  it('no deja crear cajas en la sede de otro comercio', async () => {
    const [ajena] = await listarSedes(db, comercioId)
    await expect(
      crearCaja(db, { comercioId: otroComercioId, perfilId: 'x' }, ajena!.id, {
        nombre: 'X',
        numero: 9,
      }),
    ).rejects.toMatchObject({ status: 404 })
  })
})
