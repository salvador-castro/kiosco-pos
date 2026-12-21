/**
 * Server Postgres schema (own VPS). Source of truth for `pnpm db:generate`, which writes
 * the SQL migrations into `db/migrations/` (applied with `pnpm db:migrate`).
 *
 * Conventions (PROJECT_SPEC §3 / §5):
 *  - Multi-tenant: every business table carries `comercio_id`. It always comes from the
 *    authenticated session (sesión del panel o dispositivo de caja), never from the request.
 *  - ids: uuid. Synced rows bring their UUID v7 from the caja; server-created rows default
 *    to gen_random_uuid().
 *  - Money: bigint cents. Quantities: integer thousandths. Percentages: basis points.
 *  - Synced (mutable) tables: created_at/updated_at/deleted_at/version, kept by the
 *    `tocar_fila` trigger (migration 0001). Append-only tables: only created_at.
 *  - Only the API (apps/web) connects to this database: there is no RLS, so every query
 *    filters by the session's comercio_id.
 *
 * Enums come from `@kiosco/shared`, so a new value there shows up in the next migration.
 */
import { CONDICIONES_IVA, ROLES, TIPOS_EVENTO_SEGURIDAD } from '@kiosco/shared'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

export const AMBIENTES_ARCA = ['homologacion', 'produccion'] as const

export const rolUsuario = pgEnum('rol_usuario', ROLES)
export const condicionIva = pgEnum('condicion_iva', CONDICIONES_IVA)
export const ambienteArca = pgEnum('ambiente_arca', AMBIENTES_ARCA)

/** Panel audit (logins, MFA, management). Caja events stay in eventos_seguridad. */
export const TIPOS_EVENTO_PANEL = [
  'login_ok',
  'login_fallido',
  'login_bloqueado',
  'mfa_enrolado',
  'mfa_ok',
  'mfa_fallido',
  'logout',
  'sede_creada',
  'caja_creada',
  'caja_vinculada',
  'caja_pc_reemplazada',
] as const
export type TipoEventoPanel = (typeof TIPOS_EVENTO_PANEL)[number]
export const tipoEventoPanel = pgEnum('tipo_evento_panel', TIPOS_EVENTO_PANEL)
export const tipoEventoSeguridad = pgEnum('tipo_evento_seguridad', TIPOS_EVENTO_SEGURIDAD)

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })
const id = () => uuid('id').primaryKey().defaultRandom()

/** Columns shared by every synced (mutable) table. */
const sincronizable = {
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  deletedAt: ts('deleted_at'),
  version: integer('version').notNull().default(1),
}

const noVacio = (column: string) => sql.raw(`length(trim(${column})) > 0`)
const cuitValido = sql.raw(`cuit is null or cuit ~ '^[0-9]{11}$'`)
const puntoVentaValido = sql.raw(`punto_venta is null or punto_venta between 1 and 99998`)

// ---------------------------------------------------------------------------
// Comercio, sedes y cajas
// ---------------------------------------------------------------------------

export const comercios = pgTable(
  'comercios',
  {
    id: id(),
    razonSocial: text('razon_social').notNull(),
    /** Fiscal data is optional until the admin configures ARCA (varies per client). */
    cuit: text('cuit'),
    condicionIva: condicionIva('condicion_iva'),
    domicilio: text('domicilio'),
    inicioActividades: date('inicio_actividades', { mode: 'string' }),
    puntoVenta: integer('punto_venta'),
    ambiente: ambienteArca('ambiente').notNull().default('homologacion'),
    ...sincronizable,
  },
  (t) => [
    check('comercios_razon_social_chk', noVacio('razon_social')),
    check('comercios_cuit_chk', cuitValido),
    check('comercios_punto_venta_chk', puntoVentaValido),
    uniqueIndex('comercios_cuit_key')
      .on(t.cuit)
      .where(sql`${t.deletedAt} is null`),
    index('comercios_updated_at_idx').on(t.updatedAt),
  ],
)

export const sedes = pgTable(
  'sedes',
  {
    id: id(),
    comercioId: uuid('comercio_id')
      .notNull()
      .references(() => comercios.id, { onDelete: 'restrict' }),
    nombre: text('nombre').notNull(),
    codigo: text('codigo').notNull(),
    domicilio: text('domicilio'),
    activa: boolean('activa').notNull().default(true),
    /** Own fiscal data: a sede without CUIT issues with the comercio's. */
    razonSocial: text('razon_social'),
    cuit: text('cuit'),
    condicionIva: condicionIva('condicion_iva'),
    inicioActividades: date('inicio_actividades', { mode: 'string' }),
    /** ARCA web-services (RECE) point of sale of this sede. */
    puntoVenta: integer('punto_venta'),
    ...sincronizable,
  },
  (t) => [
    check('sedes_nombre_chk', noVacio('nombre')),
    check('sedes_codigo_chk', sql.raw(`codigo ~ '^[A-Z0-9]{2,4}$'`)),
    check(
      'sedes_razon_social_chk',
      sql.raw(`razon_social is null or length(trim(razon_social)) > 0`),
    ),
    check('sedes_cuit_chk', cuitValido),
    check('sedes_punto_venta_chk', puntoVentaValido),
    uniqueIndex('sedes_nombre_key')
      .on(t.comercioId, sql`lower(${t.nombre})`)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('sedes_codigo_key')
      .on(t.comercioId, t.codigo)
      .where(sql`${t.deletedAt} is null`),
    index('sedes_comercio_updated_idx').on(t.comercioId, t.updatedAt),
  ],
)

export const cajas = pgTable(
  'cajas',
  {
    id: id(),
    comercioId: uuid('comercio_id')
      .notNull()
      .references(() => comercios.id, { onDelete: 'restrict' }),
    sedeId: uuid('sede_id')
      .notNull()
      .references(() => sedes.id, { onDelete: 'restrict' }),
    nombre: text('nombre').notNull(),
    numero: integer('numero').notNull(),
    ultimoSync: ts('ultimo_sync'),
    versionApp: text('version_app'),
    ...sincronizable,
  },
  (t) => [
    check('cajas_nombre_chk', noVacio('nombre')),
    check('cajas_numero_chk', sql.raw(`numero between 1 and 99`)),
    uniqueIndex('cajas_nombre_key')
      .on(t.sedeId, sql`lower(${t.nombre})`)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('cajas_numero_key')
      .on(t.sedeId, t.numero)
      .where(sql`${t.deletedAt} is null`),
    index('cajas_comercio_updated_idx').on(t.comercioId, t.updatedAt),
  ],
)

// ---------------------------------------------------------------------------
// Usuarios
// ---------------------------------------------------------------------------

/**
 * Users of a comercio. Synced to the cajas (without anything from `credenciales`).
 * Admin and dueño log into the panel with email + password + TOTP; everybody logs into
 * the caja with a PIN (bcrypt hash, verified offline by the desktop app).
 */
export const perfiles = pgTable(
  'perfiles',
  {
    id: id(),
    comercioId: uuid('comercio_id')
      .notNull()
      .references(() => comercios.id, { onDelete: 'restrict' }),
    /** Panel login, stored lowercase. Null for PIN-only users. */
    email: text('email'),
    nombre: text('nombre').notNull(),
    rol: rolUsuario('rol').notNull(),
    pinHash: text('pin_hash'),
    activo: boolean('activo').notNull().default(true),
    ...sincronizable,
  },
  (t) => [
    check('perfiles_nombre_chk', noVacio('nombre')),
    check(
      'perfiles_email_chk',
      sql.raw(`email is null or (email = lower(email) and email like '%_@_%')`),
    ),
    check('perfiles_credencial_chk', sql.raw(`email is not null or pin_hash is not null`)),
    check('perfiles_cajero_pin_chk', sql.raw(`rol <> 'cajero' or pin_hash is not null`)),
    uniqueIndex('perfiles_email_key')
      .on(t.email)
      .where(sql`${t.email} is not null and ${t.deletedAt} is null`),
    index('perfiles_comercio_updated_idx').on(t.comercioId, t.updatedAt),
  ],
)

/** Encargados y cajeros: sus sedes. Admin y dueño acceden a todas sin filas acá. */
export const perfilSedes = pgTable(
  'perfil_sedes',
  {
    id: id(),
    comercioId: uuid('comercio_id')
      .notNull()
      .references(() => comercios.id, { onDelete: 'restrict' }),
    perfilId: uuid('perfil_id')
      .notNull()
      .references(() => perfiles.id, { onDelete: 'cascade' }),
    sedeId: uuid('sede_id')
      .notNull()
      .references(() => sedes.id, { onDelete: 'restrict' }),
    ...sincronizable,
  },
  (t) => [
    uniqueIndex('perfil_sedes_key')
      .on(t.perfilId, t.sedeId)
      .where(sql`${t.deletedAt} is null`),
    index('perfil_sedes_comercio_updated_idx').on(t.comercioId, t.updatedAt),
  ],
)

// ---------------------------------------------------------------------------
// Autenticación (nunca se sincroniza a las cajas)
// ---------------------------------------------------------------------------

/** Panel credentials: argon2id password hash and the TOTP secret (encrypted). */
export const credenciales = pgTable('credenciales', {
  perfilId: uuid('perfil_id')
    .primaryKey()
    .references(() => perfiles.id, { onDelete: 'cascade' }),
  passwordHash: text('password_hash').notNull(),
  /** AES-256-GCM ciphertext of the TOTP secret; null until MFA is enrolled. */
  totpSecreto: text('totp_secreto'),
  totpConfirmadoEn: ts('totp_confirmado_en'),
  /** Last accepted TOTP counter: a code can't be used twice (replay). */
  totpUltimoContador: integer('totp_ultimo_contador'),
  fallosConsecutivos: integer('fallos_consecutivos').notNull().default(0),
  bloqueadoHasta: ts('bloqueado_hasta'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
})

/** Panel sessions. Only the SHA-256 of the token is stored. */
export const sesiones = pgTable(
  'sesiones',
  {
    id: id(),
    tokenHash: text('token_hash').notNull(),
    perfilId: uuid('perfil_id')
      .notNull()
      .references(() => perfiles.id, { onDelete: 'cascade' }),
    comercioId: uuid('comercio_id')
      .notNull()
      .references(() => comercios.id, { onDelete: 'restrict' }),
    /** Set once the TOTP code was verified in this session (aal2). */
    mfaVerificadaEn: ts('mfa_verificada_en'),
    creadaEn: ts('creada_en').notNull().defaultNow(),
    expiraEn: ts('expira_en').notNull(),
    ultimoUsoEn: ts('ultimo_uso_en'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    revocadaEn: ts('revocada_en'),
  },
  (t) => [
    uniqueIndex('sesiones_token_hash_key').on(t.tokenHash),
    index('sesiones_perfil_idx').on(t.perfilId),
  ],
)

/** A PC linked to a caja ("Vincular esta PC"). Only the SHA-256 of its token is stored. */
export const dispositivosCaja = pgTable(
  'dispositivos_caja',
  {
    id: id(),
    comercioId: uuid('comercio_id')
      .notNull()
      .references(() => comercios.id, { onDelete: 'restrict' }),
    cajaId: uuid('caja_id')
      .notNull()
      .references(() => cajas.id, { onDelete: 'restrict' }),
    tokenHash: text('token_hash').notNull(),
    nombreEquipo: text('nombre_equipo'),
    vinculadoPor: uuid('vinculado_por').references(() => perfiles.id, { onDelete: 'set null' }),
    creadoEn: ts('creado_en').notNull().defaultNow(),
    ultimoUsoEn: ts('ultimo_uso_en'),
    revocadoEn: ts('revocado_en'),
    revocadoPor: uuid('revocado_por').references(() => perfiles.id, { onDelete: 'set null' }),
  },
  (t) => [
    uniqueIndex('dispositivos_caja_token_hash_key').on(t.tokenHash),
    // One active PC per caja.
    uniqueIndex('dispositivos_caja_activo_key')
      .on(t.cajaId)
      .where(sql`${t.revocadoEn} is null`),
  ],
)

// ---------------------------------------------------------------------------
// Auditoría (append-only: un trigger bloquea UPDATE)
// ---------------------------------------------------------------------------

export const eventosSeguridad = pgTable(
  'eventos_seguridad',
  {
    /** UUID v7 generated by the caja. */
    id: uuid('id').primaryKey(),
    comercioId: uuid('comercio_id')
      .notNull()
      .references(() => comercios.id, { onDelete: 'restrict' }),
    sedeId: uuid('sede_id')
      .notNull()
      .references(() => sedes.id, { onDelete: 'restrict' }),
    cajaId: uuid('caja_id')
      .notNull()
      .references(() => cajas.id, { onDelete: 'restrict' }),
    /** Who did it (the perfil chosen at login). */
    perfilId: uuid('perfil_id').references(() => perfiles.id, { onDelete: 'set null' }),
    /** Encargado/dueño/admin who authorized with their PIN. */
    autorizadoPor: uuid('autorizado_por').references(() => perfiles.id, { onDelete: 'set null' }),
    /** FK added with the turnos tables (F2.2). */
    turnoId: uuid('turno_id'),
    tipo: tipoEventoSeguridad('tipo').notNull(),
    detalle: jsonb('detalle').notNull().default({}),
    /** Caja clock. */
    ocurridoEn: ts('ocurrido_en').notNull(),
    /** Received by the server. */
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('eventos_seguridad_comercio_idx').on(t.comercioId, t.ocurridoEn.desc()),
    index('eventos_seguridad_sede_idx').on(t.comercioId, t.sedeId, t.ocurridoEn.desc()),
    index('eventos_seguridad_caja_idx').on(t.cajaId, t.ocurridoEn.desc()),
    index('eventos_seguridad_perfil_idx').on(t.comercioId, t.perfilId, t.ocurridoEn.desc()),
    index('eventos_seguridad_turno_idx').on(t.turnoId),
  ],
)

/** Panel audit (append-only). perfil_id is null for logins with an unknown email. */
export const eventosPanel = pgTable(
  'eventos_panel',
  {
    id: id(),
    comercioId: uuid('comercio_id').references(() => comercios.id, { onDelete: 'restrict' }),
    perfilId: uuid('perfil_id').references(() => perfiles.id, { onDelete: 'set null' }),
    tipo: tipoEventoPanel('tipo').notNull(),
    detalle: jsonb('detalle').notNull().default({}),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('eventos_panel_comercio_idx').on(t.comercioId, t.createdAt.desc()),
    index('eventos_panel_perfil_idx').on(t.perfilId, t.createdAt.desc()),
  ],
)
