/**
 * Panel login: email + password (argon2id), then TOTP (enrol on first login).
 *
 *   iniciarSesion  → pre-MFA session (10 min) that only allows enrolling/verifying TOTP.
 *   enrolarMfa     → new TOTP secret (encrypted at rest), shown once as a QR.
 *   verificarMfa   → rotates the token: the pre-MFA session is revoked and a 12 h one is
 *                    created with mfa_verificada_en (avoids session fixation).
 *   cerrarSesion   → revokes the session.
 *
 * Password and TOTP failures share one counter: 5 in a row lock the account for 15 min.
 * Every step leaves a row in eventos_panel. The db is a parameter (PGlite in tests).
 */
import { can, type Rol } from '@kiosco/shared'
import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm'
import { Secret, TOTP } from 'otpauth'
import { ApiError, type SesionRow } from '../auth'
import { cifrar, descifrar } from '../cifrado'
import { hashPassword, verificarPassword } from '../credenciales'
import {
  comercios,
  credenciales,
  eventosPanel,
  perfiles,
  sesiones,
  type TipoEventoPanel,
} from '../db/schema'
import type { DbLike } from '../db/tipo'
import { hashToken, nuevoToken } from '../tokens'

export const MAX_FALLOS = 5
export const BLOQUEO_MS = 15 * 60_000
export const PRE_MFA_MS = 10 * 60_000
export const SESION_MS = 12 * 60 * 60_000
const EMISOR_TOTP = 'Kiosco POS'

export interface Contexto {
  ip: string | null
  userAgent: string | null
  ahora: Date
}

export interface SesionCreada {
  token: string
  expiraEn: Date
}

const CREDENCIALES_INVALIDAS = new ApiError(
  401,
  'credenciales_invalidas',
  'Email o contraseña incorrectos',
)

// Compared against when the email doesn't exist, so both paths take the same time.
let hashFicticio: Promise<string> | undefined

async function evento(
  db: DbLike,
  ctx: Contexto,
  tipo: TipoEventoPanel,
  quien: { comercioId?: string | null; perfilId?: string | null },
  detalle: Record<string, unknown> = {},
) {
  await db.insert(eventosPanel).values({
    tipo,
    comercioId: quien.comercioId ?? null,
    perfilId: quien.perfilId ?? null,
    detalle,
    ip: ctx.ip,
    userAgent: ctx.userAgent?.slice(0, 300) ?? null,
    createdAt: ctx.ahora,
  })
}

function minutos(ms: number) {
  return Math.max(1, Math.ceil(ms / 60_000))
}

function errorBloqueado(hasta: Date, ahora: Date) {
  return new ApiError(
    429,
    'bloqueado',
    `Demasiados intentos fallidos. Probá de nuevo en ${minutos(hasta.getTime() - ahora.getTime())} min`,
  )
}

/** Counts a failed password or TOTP code; the 5th in a row locks the account. */
async function registrarFallo(
  db: DbLike,
  ctx: Contexto,
  perfil: { id: string; comercioId: string },
  fallosPrevios: number,
  tipo: 'login_fallido' | 'mfa_fallido',
): Promise<ApiError | null> {
  const fallos = fallosPrevios + 1
  if (fallos >= MAX_FALLOS) {
    const hasta = new Date(ctx.ahora.getTime() + BLOQUEO_MS)
    await db
      .update(credenciales)
      .set({ fallosConsecutivos: 0, bloqueadoHasta: hasta, updatedAt: ctx.ahora })
      .where(eq(credenciales.perfilId, perfil.id))
    await evento(
      db,
      ctx,
      'login_bloqueado',
      { comercioId: perfil.comercioId, perfilId: perfil.id },
      {
        hasta: hasta.toISOString(),
      },
    )
    return errorBloqueado(hasta, ctx.ahora)
  }
  await db
    .update(credenciales)
    .set({ fallosConsecutivos: fallos, updatedAt: ctx.ahora })
    .where(eq(credenciales.perfilId, perfil.id))
  await evento(db, ctx, tipo, { comercioId: perfil.comercioId, perfilId: perfil.id }, { fallos })
  return null
}

async function crearSesion(
  db: DbLike,
  ctx: Contexto,
  perfil: { id: string; comercioId: string },
  mfa: boolean,
): Promise<SesionCreada> {
  const token = nuevoToken()
  const expiraEn = new Date(ctx.ahora.getTime() + (mfa ? SESION_MS : PRE_MFA_MS))
  await db.insert(sesiones).values({
    tokenHash: hashToken(token),
    perfilId: perfil.id,
    comercioId: perfil.comercioId,
    mfaVerificadaEn: mfa ? ctx.ahora : null,
    creadaEn: ctx.ahora,
    expiraEn,
    ip: ctx.ip,
    userAgent: ctx.userAgent?.slice(0, 300) ?? null,
  })
  return { token, expiraEn }
}

/** Live session by token hash (not revoked or expired; active perfil of a live comercio). */
export async function buscarSesion(
  db: DbLike,
  tokenHash: string,
  ahora?: Date,
): Promise<SesionRow | null> {
  const [row] = await db
    .select({
      sesionId: sesiones.id,
      perfilId: perfiles.id,
      comercioId: perfiles.comercioId,
      rol: perfiles.rol,
      nombre: perfiles.nombre,
      email: perfiles.email,
      mfaVerificadaEn: sesiones.mfaVerificadaEn,
    })
    .from(sesiones)
    .innerJoin(perfiles, eq(perfiles.id, sesiones.perfilId))
    .innerJoin(comercios, eq(comercios.id, perfiles.comercioId))
    .where(
      and(
        eq(sesiones.tokenHash, tokenHash),
        isNull(sesiones.revocadaEn),
        gt(sesiones.expiraEn, ahora ?? sql`now()`),
        eq(sesiones.comercioId, perfiles.comercioId),
        eq(perfiles.activo, true),
        isNull(perfiles.deletedAt),
        isNull(comercios.deletedAt),
      ),
    )
    .limit(1)
  if (!row) return null
  const { mfaVerificadaEn, ...resto } = row
  return { ...resto, mfa: mfaVerificadaEn !== null }
}

export async function iniciarSesion(
  db: DbLike,
  datos: { email: string; password: string },
  ctx: Contexto,
): Promise<SesionCreada & { paso: 'enrolar' | 'verificar' }> {
  const email = datos.email.trim().toLowerCase()
  const [p] = await db
    .select({
      id: perfiles.id,
      comercioId: perfiles.comercioId,
      rol: perfiles.rol,
      activo: perfiles.activo,
      passwordHash: credenciales.passwordHash,
      fallos: credenciales.fallosConsecutivos,
      bloqueadoHasta: credenciales.bloqueadoHasta,
      totpConfirmadoEn: credenciales.totpConfirmadoEn,
    })
    .from(perfiles)
    .innerJoin(credenciales, eq(credenciales.perfilId, perfiles.id))
    .innerJoin(comercios, eq(comercios.id, perfiles.comercioId))
    .where(and(eq(perfiles.email, email), isNull(perfiles.deletedAt), isNull(comercios.deletedAt)))
    .limit(1)

  if (!p) {
    hashFicticio ??= hashPassword('contraseña-ficticia-para-igualar-tiempos')
    await verificarPassword(await hashFicticio, datos.password)
    await evento(db, ctx, 'login_fallido', {}, { email: email.slice(0, 120), motivo: 'email' })
    throw CREDENCIALES_INVALIDAS
  }
  if (p.bloqueadoHasta && p.bloqueadoHasta > ctx.ahora) {
    await evento(db, ctx, 'login_bloqueado', { comercioId: p.comercioId, perfilId: p.id })
    throw errorBloqueado(p.bloqueadoHasta, ctx.ahora)
  }
  if (!(await verificarPassword(p.passwordHash, datos.password))) {
    throw (await registrarFallo(db, ctx, p, p.fallos, 'login_fallido')) ?? CREDENCIALES_INVALIDAS
  }
  if (!p.activo || !can({ rol: p.rol as Rol }, 'panel.acceso')) {
    await evento(
      db,
      ctx,
      'login_fallido',
      { comercioId: p.comercioId, perfilId: p.id },
      {
        motivo: 'sin_acceso',
      },
    )
    throw new ApiError(403, 'sin_acceso', 'Tu usuario no tiene acceso al panel')
  }
  await db
    .update(credenciales)
    .set({ fallosConsecutivos: 0, bloqueadoHasta: null, updatedAt: ctx.ahora })
    .where(eq(credenciales.perfilId, p.id))
  await evento(db, ctx, 'login_ok', { comercioId: p.comercioId, perfilId: p.id })
  const sesion = await crearSesion(db, ctx, p, false)
  return { ...sesion, paso: p.totpConfirmadoEn ? 'verificar' : 'enrolar' }
}

function totp(secreto: Secret | string, email: string | null) {
  return new TOTP({
    issuer: EMISOR_TOTP,
    label: email ?? 'panel',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: typeof secreto === 'string' ? Secret.fromBase32(secreto) : secreto,
  })
}

function exigirPreMfa(sesion: SesionRow) {
  if (sesion.mfa) throw new ApiError(409, 'mfa_ya_verificado', 'La sesión ya está verificada')
}

/** New secret for the authenticator app. Only before MFA was ever confirmed. */
export async function enrolarMfa(
  db: DbLike,
  sesion: SesionRow,
  clave: Buffer,
  ctx: Contexto,
): Promise<{ secreto: string; uri: string }> {
  exigirPreMfa(sesion)
  const [c] = await db
    .select({ confirmado: credenciales.totpConfirmadoEn })
    .from(credenciales)
    .where(eq(credenciales.perfilId, sesion.perfilId))
  if (!c) throw new ApiError(403, 'sin_acceso', 'Tu usuario no tiene acceso al panel')
  if (c.confirmado) {
    throw new ApiError(409, 'mfa_ya_configurado', 'La app de autenticación ya está configurada')
  }
  const secreto = new Secret({ size: 20 })
  await db
    .update(credenciales)
    .set({
      totpSecreto: cifrar(secreto.base32, clave, `totp:${sesion.perfilId}`),
      totpUltimoContador: null,
      updatedAt: ctx.ahora,
    })
    .where(eq(credenciales.perfilId, sesion.perfilId))
  return { secreto: secreto.base32, uri: totp(secreto, sesion.email).toString() }
}

/** Checks the 6-digit code and upgrades to a full session (new token). */
export async function verificarMfa(
  db: DbLike,
  sesion: SesionRow,
  codigo: string,
  clave: Buffer,
  ctx: Contexto,
): Promise<SesionCreada> {
  exigirPreMfa(sesion)
  const [c] = await db
    .select({
      secreto: credenciales.totpSecreto,
      confirmado: credenciales.totpConfirmadoEn,
      ultimo: credenciales.totpUltimoContador,
      fallos: credenciales.fallosConsecutivos,
      bloqueadoHasta: credenciales.bloqueadoHasta,
    })
    .from(credenciales)
    .where(eq(credenciales.perfilId, sesion.perfilId))
  if (!c?.secreto) {
    throw new ApiError(409, 'mfa_sin_configurar', 'Primero configurá la app de autenticación')
  }
  const perfil = { id: sesion.perfilId, comercioId: sesion.comercioId }
  if (c.bloqueadoHasta && c.bloqueadoHasta > ctx.ahora) {
    throw errorBloqueado(c.bloqueadoHasta, ctx.ahora)
  }
  const t = totp(descifrar(c.secreto, clave, `totp:${sesion.perfilId}`), sesion.email)
  const timestamp = ctx.ahora.getTime()
  const delta = /^\d{6}$/.test(codigo)
    ? t.validate({ token: codigo, timestamp, window: 1, afterCounter: c.ultimo })
    : null
  if (delta === null) {
    throw (
      (await registrarFallo(db, ctx, perfil, c.fallos, 'mfa_fallido')) ??
      new ApiError(401, 'codigo_invalido', 'El código no es válido o ya se usó')
    )
  }
  const contador = t.counter({ timestamp }) + delta
  // Conditional update: two concurrent requests with the same code can't both win.
  const marcado = await db
    .update(credenciales)
    .set({
      totpUltimoContador: contador,
      totpConfirmadoEn: c.confirmado ?? ctx.ahora,
      fallosConsecutivos: 0,
      updatedAt: ctx.ahora,
    })
    .where(
      and(
        eq(credenciales.perfilId, sesion.perfilId),
        or(isNull(credenciales.totpUltimoContador), lt(credenciales.totpUltimoContador, contador)),
      ),
    )
    .returning({ perfilId: credenciales.perfilId })
  if (marcado.length === 0) {
    throw new ApiError(401, 'codigo_invalido', 'El código no es válido o ya se usó')
  }
  if (!c.confirmado) await evento(db, ctx, 'mfa_enrolado', perfil)
  await db.update(sesiones).set({ revocadaEn: ctx.ahora }).where(eq(sesiones.id, sesion.sesionId))
  await evento(db, ctx, 'mfa_ok', perfil)
  return crearSesion(db, ctx, perfil, true)
}

export async function cerrarSesion(db: DbLike, sesion: SesionRow, ctx: Contexto): Promise<void> {
  await db
    .update(sesiones)
    .set({ revocadaEn: ctx.ahora })
    .where(and(eq(sesiones.id, sesion.sesionId), isNull(sesiones.revocadaEn)))
  await evento(db, ctx, 'logout', { comercioId: sesion.comercioId, perfilId: sesion.perfilId })
}
