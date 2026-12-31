import { randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { eq } from 'drizzle-orm'
import { Secret, TOTP } from 'otpauth'
import { beforeAll, describe, expect, it } from 'vitest'
import { crearDbPrueba } from '../../../db/testing'
import { hashPassword } from '../credenciales'
import {
  comercios,
  credenciales,
  dispositivosCaja,
  eventosPanel,
  perfiles,
  perfilSedes,
  sedes,
  sesiones,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import { hashToken } from '../tokens'
import { estadoFacturacion } from './facturacion'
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
  contarCodigosRecuperacion,
  enrolarMfa,
  iniciarSesion,
  regenerarCodigosRecuperacion,
  verificarMfa,
  type Contexto,
} from './sesion'
import { cambiarPinUsuario, crearUsuarioPanel } from './usuarios'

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
    expect(uri).toContain('otpauth://totp/Albert:admin%40uno.com')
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
    expect(ok.codigosRecuperacion).toHaveLength(10) // handed over once, on first enrollment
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

  it('código de recuperación: entra una vez, no se reusa, y se regeneran', async () => {
    await usuario('recup@uno.com', 'duenio')
    const login = await iniciarSesion(db, { email: 'recup@uno.com', password: PASS }, ctx())
    const pre = await sesion(login.token)
    const { secreto } = await enrolarMfa(db, pre, clave, ctx())
    const ok = await verificarMfa(db, pre, codigo(secreto), clave, ctx())
    const codigos = ok.codigosRecuperacion!
    const perfilId = pre.perfilId
    expect(await contarCodigosRecuperacion(db, perfilId)).toBe(10)

    // New login, using a recovery code instead of the authenticator app.
    const login2 = await iniciarSesion(db, { email: 'recup@uno.com', password: PASS }, ctx(1000))
    const pre2 = await sesion(login2.token, ctx(1000))
    const entrada = await verificarMfa(db, pre2, codigos[0]!, clave, ctx(1000))
    expect(await sesion(entrada.token, ctx(1000))).toMatchObject({ mfa: true, perfilId })
    expect(await contarCodigosRecuperacion(db, perfilId)).toBe(9)

    // The same code can't be used twice.
    const login3 = await iniciarSesion(db, { email: 'recup@uno.com', password: PASS }, ctx(2000))
    const pre3 = await sesion(login3.token, ctx(2000))
    await expect(verificarMfa(db, pre3, codigos[0]!, clave, ctx(2000))).rejects.toMatchObject({
      code: 'codigo_invalido',
    })

    // Regenerating invalidates the old set and hands over a fresh one.
    const nuevos = await regenerarCodigosRecuperacion(db, { perfilId, comercioId }, ctx(3000))
    expect(nuevos).toHaveLength(10)
    expect(await contarCodigosRecuperacion(db, perfilId)).toBe(10)
    const login4 = await iniciarSesion(db, { email: 'recup@uno.com', password: PASS }, ctx(4000))
    const pre4 = await sesion(login4.token, ctx(4000))
    await expect(verificarMfa(db, pre4, codigos[1]!, clave, ctx(4000))).rejects.toMatchObject({
      code: 'codigo_invalido',
    })
    await expect(verificarMfa(db, pre4, nuevos[0]!, clave, ctx(4000))).resolves.toHaveProperty(
      'token',
    )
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
      ingresosBrutos: null,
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
      ingresosBrutos: null,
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

  it('no elimina una caja con una PC vinculada: pide desvincularla antes', async () => {
    const a = { comercioId, perfilId: (await db.select().from(perfiles).limit(1))[0]!.id }
    const { id: sedeId } = await crearSede(db, a, {
      nombre: 'Caballito',
      codigo: 'CAB',
      domicilio: null,
      razonSocial: null,
      cuit: null,
      condicionIva: null,
      ingresosBrutos: null,
      inicioActividades: null,
      puntoVenta: null,
    })
    const { id: cajaId } = await crearCaja(db, a, sedeId, { nombre: 'Caja 1', numero: 1 })
    await db.insert(dispositivosCaja).values({
      comercioId,
      cajaId,
      tokenHash: hashToken(`tok-${cajaId}`),
      nombreEquipo: 'PC Mostrador',
      vinculadoPor: a.perfilId,
      creadoEn: new Date(),
    })
    await expect(eliminarCaja(db, a, cajaId)).rejects.toMatchObject({
      status: 409,
      code: 'caja_con_pc',
    })
    // La caja sigue existiendo: no se borró.
    expect((await listarSedes(db, comercioId)).find((x) => x.id === sedeId)!.cajas).toHaveLength(1)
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
      ingresosBrutos: null,
      inicioActividades: null,
      puntoVenta: null,
    })
    await editarDatosFiscales(db, a, id, {
      razonSocial: 'Kiosco SRL',
      cuit: '30710000001',
      condicionIva: 'responsable_inscripto',
      ingresosBrutos: '30710000001',
      inicioActividades: '2020-01-01',
      puntoVenta: 3,
    })
    const sede = (await listarSedes(db, comercioId)).find((x) => x.id === id)
    expect(sede).toMatchObject({
      razonSocial: 'Kiosco SRL',
      cuit: '30710000001',
      condicionIva: 'responsable_inscripto',
      ingresosBrutos: '30710000001',
      inicioActividades: '2020-01-01',
      puntoVenta: 3,
    })
  })

  it('no se puede facturar sin inicio de actividades: aparece en "faltan" hasta cargarlo', async () => {
    const a = { comercioId, perfilId: (await db.select().from(perfiles).limit(1))[0]!.id }
    const { id } = await crearSede(db, a, {
      nombre: 'Núñez',
      codigo: 'NUN',
      domicilio: null,
      razonSocial: null,
      cuit: null,
      condicionIva: null,
      ingresosBrutos: null,
      inicioActividades: null,
      puntoVenta: null,
    })
    // Emisor completo salvo la fecha de inicio (CUIT propio → se evalúa con los datos de la sede).
    const base = {
      razonSocial: 'Kiosco SRL',
      cuit: '30710000001',
      condicionIva: 'responsable_inscripto' as const,
      ingresosBrutos: '30710000001',
      puntoVenta: 3,
    }
    await editarDatosFiscales(db, a, id, { ...base, inicioActividades: null })
    const sinFecha = (await estadoFacturacion(db, comercioId)).sedes.find((x) => x.id === id)!
    expect(sinFecha.faltan).toContain('inicio de actividades')

    await editarDatosFiscales(db, a, id, { ...base, inicioActividades: '2020-01-01' })
    const conFecha = (await estadoFacturacion(db, comercioId)).sedes.find((x) => x.id === id)!
    expect(conFecha.faltan).not.toContain('inicio de actividades')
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

describe('usuarios: alta y PIN desde el panel', () => {
  const admin = async () => {
    const [a] = await db
      .select({ id: perfiles.id })
      .from(perfiles)
      .where(eq(perfiles.email, 'admin@uno.com'))
    return { comercioId, perfilId: a!.id, rol: 'admin' as const }
  }
  let sedeId = ''
  beforeAll(async () => {
    const [s] = await db
      .insert(sedes)
      .values({ comercioId, nombre: 'Sede Usuarios', codigo: 'SU' })
      .returning({ id: sedes.id })
    sedeId = s!.id
  }, 30_000)

  it('crea un cajero con PIN hasheado (bcrypt), su sede y evento, sin PIN en claro', async () => {
    const actor = await admin()
    const { id } = await crearUsuarioPanel(db, actor, {
      nombre: 'Caja Ana',
      rol: 'cajero',
      sedes: [sedeId],
      pin: '4826',
      pinConfirmacion: '4826',
    })
    const [p] = await db.select().from(perfiles).where(eq(perfiles.id, id))
    expect(p?.rol).toBe('cajero')
    expect(p?.pinHash?.startsWith('$2')).toBe(true)
    expect(await bcrypt.compare('4826', p!.pinHash!)).toBe(true)
    const ps = await db.select().from(perfilSedes).where(eq(perfilSedes.perfilId, id))
    expect(ps.map((x) => x.sedeId)).toEqual([sedeId])
    const ev = await db.select().from(eventosPanel).where(eq(eventosPanel.tipo, 'usuario_creado'))
    expect(ev.length).toBeGreaterThanOrEqual(1)
    expect(JSON.stringify(ev)).not.toContain('4826')
  })

  it('rechaza un nombre repetido (sin distinguir mayúsculas)', async () => {
    const actor = await admin()
    await crearUsuarioPanel(db, actor, {
      nombre: 'Repetido',
      rol: 'cajero',
      sedes: [sedeId],
      pin: '4826',
      pinConfirmacion: '4826',
    })
    await expect(
      crearUsuarioPanel(db, actor, {
        nombre: 'repetido',
        rol: 'cajero',
        sedes: [sedeId],
        pin: '9360',
        pinConfirmacion: '9360',
      }),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('un dueño no puede crear un administrador', async () => {
    const [d] = await db
      .select({ id: perfiles.id })
      .from(perfiles)
      .where(eq(perfiles.email, 'bloq@uno.com'))
    await expect(
      crearUsuarioPanel(
        db,
        { comercioId, perfilId: d!.id, rol: 'duenio' },
        {
          nombre: 'Otro Admin',
          rol: 'admin',
          sedes: [],
          pin: '482607',
          pinConfirmacion: '482607',
          email: 'otroadmin@uno.com',
          password: 'contrasena-larga-1',
        },
      ),
    ).rejects.toMatchObject({ status: 403 })
  })

  it('cambia el PIN de un usuario', async () => {
    const actor = await admin()
    const { id } = await crearUsuarioPanel(db, actor, {
      nombre: 'Para PIN',
      rol: 'cajero',
      sedes: [sedeId],
      pin: '7294',
      pinConfirmacion: '7294',
    })
    await cambiarPinUsuario(db, actor, id, { pin: '3807', pinConfirmacion: '3807' })
    const [p] = await db.select().from(perfiles).where(eq(perfiles.id, id))
    expect(await bcrypt.compare('3807', p!.pinHash!)).toBe(true)
    expect(await bcrypt.compare('7294', p!.pinHash!)).toBe(false)
  })

  it('no deja tocar el PIN de un usuario de otro comercio', async () => {
    const actor = await admin()
    const { id } = await crearUsuarioPanel(db, actor, {
      nombre: 'Propio',
      rol: 'cajero',
      sedes: [sedeId],
      pin: '9360',
      pinConfirmacion: '9360',
    })
    await expect(
      cambiarPinUsuario(db, { comercioId: otroComercioId, perfilId: 'x', rol: 'admin' }, id, {
        pin: '8605',
        pinConfirmacion: '8605',
      }),
    ).rejects.toMatchObject({ status: 404 })
  })
})
