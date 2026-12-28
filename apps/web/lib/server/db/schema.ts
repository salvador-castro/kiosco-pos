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
 *  - Pull (F2.2): tables the cajas download carry `cambio_tx`, the id of the transaction
 *    that last wrote the row (trigger `marcar_cambio`, migration 0006). The cursor of
 *    GET /api/sync/pull is a transaction id, which never misses a row committed late.
 *  - Rows that reference others of the same comercio use composite foreign keys
 *    (comercio_id, x_id) → (comercio_id, id): a caja can't point at another comercio's rows.
 *  - Only the API (apps/web) connects to this database: there is no RLS, so every query
 *    filters by the session's comercio_id.
 *
 * Enums come from `@kiosco/shared`, so a new value there shows up in the next migration.
 */
import {
  CONDICIONES_IVA,
  ESTADOS_COMPROBANTE,
  ESTADOS_ENVIO,
  ESTADOS_FISCALES,
  ESTADOS_TURNO,
  ESTADOS_VENTA,
  MEDIOS_PAGO,
  ROLES,
  TIPOS_EVENTO_SEGURIDAD,
  TIPOS_MOVIMIENTO_CAJA,
  TIPOS_MOVIMIENTO_STOCK,
  UNIDADES_VENTA,
} from '@kiosco/shared'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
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
  'mfa_recuperacion',
  'codigos_recuperacion_generados',
  'logout',
  'sede_creada',
  'sede_editada',
  'caja_creada',
  'caja_editada',
  'caja_eliminada',
  'caja_vinculada',
  'caja_desvinculada',
  'caja_pc_reemplazada',
  'productos_importados',
  'compra_registrada',
  'compra_anulada',
  'envio_creado',
  'envio_anulado',
  'arca_certificado_cargado',
  'arca_facturacion_cambiada',
  'precios_actualizados',
  'producto_creado',
  'producto_editado',
  'usuario_creado',
  'usuario_editado',
  'usuario_eliminado',
  'usuario_desactivado',
  'usuario_reactivado',
  'usuario_sedes_cambiadas',
  'usuario_pin_cambiado',
  'usuario_clave_cambiada',
] as const
export type TipoEventoPanel = (typeof TIPOS_EVENTO_PANEL)[number]
export const tipoEventoPanel = pgEnum('tipo_evento_panel', TIPOS_EVENTO_PANEL)
export const tipoEventoSeguridad = pgEnum('tipo_evento_seguridad', TIPOS_EVENTO_SEGURIDAD)
export const medioPago = pgEnum('medio_pago', MEDIOS_PAGO)
export const unidadVenta = pgEnum('unidad_venta', UNIDADES_VENTA)
export const tipoMovimientoStock = pgEnum('tipo_movimiento_stock', TIPOS_MOVIMIENTO_STOCK)
export const tipoMovimientoCaja = pgEnum('tipo_movimiento_caja', TIPOS_MOVIMIENTO_CAJA)
export const estadoTurno = pgEnum('estado_turno', ESTADOS_TURNO)
export const estadoVenta = pgEnum('estado_venta', ESTADOS_VENTA)
export const estadoFiscal = pgEnum('estado_fiscal', ESTADOS_FISCALES)
export const estadoEnvio = pgEnum('estado_envio', ESTADOS_ENVIO)
export const estadoComprobante = pgEnum('estado_comprobante', ESTADOS_COMPROBANTE)

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })
const id = () => uuid('id').primaryKey().defaultRandom()

/** Columns shared by every synced (mutable) table. */
const sincronizable = {
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  deletedAt: ts('deleted_at'),
  version: integer('version').notNull().default(1),
}

/** Transaction that last wrote the row (pull cursor), set by the `marcar_cambio` trigger. */
const cambioTx = { cambioTx: bigint('cambio_tx', { mode: 'number' }).notNull().default(0) }
/** Money: bigint cents, read as number (safe up to 2^53). */
const centavos = (name: string) => bigint(name, { mode: 'number' })
/** Target of composite foreign keys: (comercio_id, id). */
const claveComercio = (tabla: string, t: { comercioId: AnyPgColumn; id: AnyPgColumn }) =>
  unique(`${tabla}_comercio_id_key`).on(t.comercioId, t.id)
/** Composite FK (comercio_id, col) → parent (comercio_id, id). */
const fkComercio = (
  name: string,
  t: { comercioId: AnyPgColumn },
  col: AnyPgColumn,
  padre: { comercioId: AnyPgColumn; id: AnyPgColumn },
) =>
  foreignKey({ name, columns: [t.comercioId, col], foreignColumns: [padre.comercioId, padre.id] })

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
    ingresosBrutos: text('ingresos_brutos'),
    domicilio: text('domicilio'),
    inicioActividades: date('inicio_actividades', { mode: 'string' }),
    puntoVenta: integer('punto_venta'),
    ambiente: ambienteArca('ambiente').notNull().default('homologacion'),
    ...sincronizable,
    ...cambioTx,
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
    ingresosBrutos: text('ingresos_brutos'),
    inicioActividades: date('inicio_actividades', { mode: 'string' }),
    /** ARCA web-services (RECE) point of sale of this sede. */
    puntoVenta: integer('punto_venta'),
    /**
     * Sales from this moment on are invoiced (set from the panel; server-only, never
     * pushed by a caja). Null = the sede doesn't invoice. Lets the switch from the old
     * system happen at a chosen time.
     */
    facturacionDesde: ts('facturacion_desde'),
    ...sincronizable,
    ...cambioTx,
  },
  (t) => [
    claveComercio('sedes', t),
    index('sedes_comercio_cambio_idx').on(t.comercioId, t.cambioTx),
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
    ...cambioTx,
  },
  (t) => [
    claveComercio('cajas', t),
    fkComercio('cajas_sede_fk', t, t.sedeId, sedes),
    index('cajas_comercio_cambio_idx').on(t.comercioId, t.cambioTx),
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
    ...cambioTx,
  },
  (t) => [
    claveComercio('perfiles', t),
    index('perfiles_comercio_cambio_idx').on(t.comercioId, t.cambioTx),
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
    ...cambioTx,
  },
  (t) => [
    fkComercio('perfil_sedes_perfil_fk', t, t.perfilId, perfiles),
    fkComercio('perfil_sedes_sede_fk', t, t.sedeId, sedes),
    index('perfil_sedes_comercio_cambio_idx').on(t.comercioId, t.cambioTx),
    uniqueIndex('perfil_sedes_key')
      .on(t.perfilId, t.sedeId)
      .where(sql`${t.deletedAt} is null`),
    index('perfil_sedes_comercio_updated_idx').on(t.comercioId, t.updatedAt),
  ],
)

// ---------------------------------------------------------------------------
// Catálogo (F2.2: lo editan las cajas y el panel; gana el cambio más reciente)
// ---------------------------------------------------------------------------

const comercioId = () =>
  uuid('comercio_id')
    .notNull()
    .references(() => comercios.id, { onDelete: 'restrict' })

export const categorias = pgTable(
  'categorias',
  {
    id: id(),
    comercioId: comercioId(),
    nombre: text('nombre').notNull(),
    ...sincronizable,
    ...cambioTx,
  },
  (t) => [
    claveComercio('categorias', t),
    check('categorias_nombre_chk', noVacio('nombre')),
    uniqueIndex('categorias_nombre_key')
      .on(t.comercioId, sql`lower(${t.nombre})`)
      .where(sql`${t.deletedAt} is null`),
    index('categorias_comercio_cambio_idx').on(t.comercioId, t.cambioTx),
  ],
)

export const proveedores = pgTable(
  'proveedores',
  {
    id: id(),
    comercioId: comercioId(),
    nombre: text('nombre').notNull(),
    cuit: text('cuit'),
    telefono: text('telefono'),
    email: text('email'),
    notas: text('notas'),
    ...sincronizable,
    ...cambioTx,
  },
  (t) => [
    claveComercio('proveedores', t),
    check('proveedores_nombre_chk', noVacio('nombre')),
    uniqueIndex('proveedores_nombre_key')
      .on(t.comercioId, sql`lower(${t.nombre})`)
      .where(sql`${t.deletedAt} is null`),
    index('proveedores_comercio_cambio_idx').on(t.comercioId, t.cambioTx),
  ],
)

export const productos = pgTable(
  'productos',
  {
    id: id(),
    comercioId: comercioId(),
    nombre: text('nombre').notNull(),
    categoriaId: uuid('categoria_id'),
    proveedorId: uuid('proveedor_id'),
    unidadVenta: unidadVenta('unidad_venta').notNull().default('unidad'),
    costo: centavos('costo').notNull().default(0),
    margenBps: integer('margen_bps'),
    /** Final consumer price (IVA included). */
    precioVenta: centavos('precio_venta').notNull(),
    alicuotaIvaBps: integer('alicuota_iva_bps').notNull().default(2100),
    /** Thousandths. */
    stockMinimo: integer('stock_minimo').notNull().default(0),
    controlaStock: boolean('controla_stock').notNull().default(true),
    activo: boolean('activo').notNull().default(true),
    creadoPor: uuid('creado_por'),
    /** Created by an encargado: enabled only in their sede until a dueño/admin reviews it. */
    revisionPendiente: boolean('revision_pendiente').notNull().default(false),
    ...sincronizable,
    ...cambioTx,
  },
  (t) => [
    claveComercio('productos', t),
    fkComercio('productos_categoria_fk', t, t.categoriaId, categorias),
    fkComercio('productos_proveedor_fk', t, t.proveedorId, proveedores),
    fkComercio('productos_creado_por_fk', t, t.creadoPor, perfiles),
    check('productos_nombre_chk', noVacio('nombre')),
    check('productos_precio_chk', sql`${t.precioVenta} >= 0 and ${t.costo} >= 0`),
    index('productos_comercio_cambio_idx').on(t.comercioId, t.cambioTx),
  ],
)

/** Per-sede values (disabled, own price, own min stock). No row = general values. */
export const productoSede = pgTable(
  'producto_sede',
  {
    id: id(),
    comercioId: comercioId(),
    productoId: uuid('producto_id').notNull(),
    sedeId: uuid('sede_id').notNull(),
    habilitado: boolean('habilitado').notNull().default(true),
    precioVenta: centavos('precio_venta'),
    stockMinimo: integer('stock_minimo'),
    ...sincronizable,
    ...cambioTx,
  },
  (t) => [
    fkComercio('producto_sede_producto_fk', t, t.productoId, productos),
    fkComercio('producto_sede_sede_fk', t, t.sedeId, sedes),
    uniqueIndex('producto_sede_key')
      .on(t.productoId, t.sedeId)
      .where(sql`${t.deletedAt} is null`),
    check(
      'producto_sede_valores_chk',
      sql`(${t.precioVenta} is null or ${t.precioVenta} >= 0) and (${t.stockMinimo} is null or ${t.stockMinimo} >= 0)`,
    ),
    index('producto_sede_comercio_cambio_idx').on(t.comercioId, t.cambioTx),
  ],
)

/** Barcodes: unique per comercio among live rows. */
export const productoCodigos = pgTable(
  'producto_codigos',
  {
    id: id(),
    comercioId: comercioId(),
    productoId: uuid('producto_id').notNull(),
    codigo: text('codigo').notNull(),
    ...sincronizable,
    ...cambioTx,
  },
  (t) => [
    fkComercio('producto_codigos_producto_fk', t, t.productoId, productos),
    check('producto_codigos_codigo_chk', noVacio('codigo')),
    uniqueIndex('producto_codigos_codigo_key')
      .on(t.comercioId, t.codigo)
      .where(sql`${t.deletedAt} is null`),
    index('producto_codigos_comercio_cambio_idx').on(t.comercioId, t.cambioTx),
  ],
)

/** Append-only. sede_id null = general price. */
export const historialPrecios = pgTable(
  'historial_precios',
  {
    id: uuid('id').primaryKey(),
    comercioId: comercioId(),
    productoId: uuid('producto_id').notNull(),
    sedeId: uuid('sede_id'),
    precioAnterior: centavos('precio_anterior'),
    precioNuevo: centavos('precio_nuevo').notNull(),
    costoAnterior: centavos('costo_anterior'),
    costoNuevo: centavos('costo_nuevo'),
    perfilId: uuid('perfil_id'),
    motivo: text('motivo'),
    loteId: uuid('lote_id'),
    createdAt: ts('created_at').notNull(),
    ...cambioTx,
  },
  (t) => [
    fkComercio('historial_precios_producto_fk', t, t.productoId, productos),
    fkComercio('historial_precios_sede_fk', t, t.sedeId, sedes),
    fkComercio('historial_precios_perfil_fk', t, t.perfilId, perfiles),
    index('historial_precios_producto_idx').on(t.productoId, t.createdAt),
    index('historial_precios_comercio_cambio_idx').on(t.comercioId, t.cambioTx),
  ],
)

/** Settings with `ambito = comercio` (the caja-only ones never leave the PC). */
export const config = pgTable(
  'config',
  {
    comercioId: comercioId(),
    clave: text('clave').notNull(),
    valor: jsonb('valor').notNull(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    ...cambioTx,
  },
  (t) => [
    primaryKey({ columns: [t.comercioId, t.clave] }),
    index('config_comercio_cambio_idx').on(t.comercioId, t.cambioTx),
  ],
)

// ---------------------------------------------------------------------------
// Operación (sube de las cajas; cada fila es de una sede y una caja)
// ---------------------------------------------------------------------------

/** sede_id and caja_id of an operation row, checked against each other. */
const deCaja = () => ({
  comercioId: comercioId(),
  sedeId: uuid('sede_id').notNull(),
  cajaId: uuid('caja_id').notNull(),
})

export const turnos = pgTable(
  'turnos',
  {
    id: uuid('id').primaryKey(),
    ...deCaja(),
    numero: integer('numero').notNull(),
    perfilId: uuid('perfil_id').notNull(),
    abiertoEn: ts('abierto_en').notNull(),
    montoSugerido: centavos('monto_sugerido'),
    montoInicial: centavos('monto_inicial').notNull().default(0),
    diferenciaApertura: centavos('diferencia_apertura').notNull().default(0),
    motivoDiferenciaApertura: text('motivo_diferencia_apertura'),
    estado: estadoTurno('estado').notNull().default('abierto'),
    cerradoEn: ts('cerrado_en'),
    perfilCierreId: uuid('perfil_cierre_id'),
    cierreForzado: boolean('cierre_forzado').notNull().default(false),
    autorizadoCierrePor: uuid('autorizado_cierre_por'),
    diferencia: centavos('diferencia'),
    efectivoDejado: centavos('efectivo_dejado'),
    ...sincronizable,
  },
  (t) => [
    claveComercio('turnos', t),
    fkComercio('turnos_sede_fk', t, t.sedeId, sedes),
    fkComercio('turnos_caja_fk', t, t.cajaId, cajas),
    fkComercio('turnos_perfil_fk', t, t.perfilId, perfiles),
    fkComercio('turnos_perfil_cierre_fk', t, t.perfilCierreId, perfiles),
    fkComercio('turnos_autorizado_fk', t, t.autorizadoCierrePor, perfiles),
    uniqueIndex('turnos_numero_key').on(t.cajaId, t.numero),
    index('turnos_comercio_sede_idx').on(t.comercioId, t.sedeId, t.abiertoEn.desc()),
  ],
)

/** Closing count per payment method (insert-only). */
export const arqueosCaja = pgTable(
  'arqueos_caja',
  {
    id: uuid('id').primaryKey(),
    comercioId: comercioId(),
    turnoId: uuid('turno_id').notNull(),
    medio: medioPago('medio').notNull(),
    calculado: centavos('calculado').notNull(),
    declarado: centavos('declarado').notNull(),
    contado: boolean('contado').notNull().default(true),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    fkComercio('arqueos_caja_turno_fk', t, t.turnoId, turnos),
    uniqueIndex('arqueos_caja_turno_medio_key').on(t.turnoId, t.medio),
  ],
)

/** Cash withdrawals / deposits (append-only). */
export const movimientosCaja = pgTable(
  'movimientos_caja',
  {
    id: uuid('id').primaryKey(),
    ...deCaja(),
    turnoId: uuid('turno_id').notNull(),
    tipo: tipoMovimientoCaja('tipo').notNull(),
    monto: centavos('monto').notNull(),
    motivo: text('motivo').notNull(),
    perfilId: uuid('perfil_id').notNull(),
    autorizadoPor: uuid('autorizado_por'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    fkComercio('movimientos_caja_sede_fk', t, t.sedeId, sedes),
    fkComercio('movimientos_caja_caja_fk', t, t.cajaId, cajas),
    fkComercio('movimientos_caja_turno_fk', t, t.turnoId, turnos),
    fkComercio('movimientos_caja_perfil_fk', t, t.perfilId, perfiles),
    fkComercio('movimientos_caja_autorizado_fk', t, t.autorizadoPor, perfiles),
    check('movimientos_caja_monto_chk', sql`${t.monto} > 0`),
    index('movimientos_caja_turno_idx').on(t.turnoId),
  ],
)

export const ventas = pgTable(
  'ventas',
  {
    id: uuid('id').primaryKey(),
    ...deCaja(),
    turnoId: uuid('turno_id').notNull(),
    perfilId: uuid('perfil_id').notNull(),
    /** Internal sequential number per caja. */
    numero: integer('numero').notNull(),
    fecha: ts('fecha').notNull(),
    subtotal: centavos('subtotal').notNull(),
    descuento: centavos('descuento').notNull().default(0),
    total: centavos('total').notNull(),
    estado: estadoVenta('estado').notNull().default('completada'),
    tipoComprobante: integer('tipo_comprobante'),
    puntoVenta: integer('punto_venta'),
    numeroComprobante: bigint('numero_comprobante', { mode: 'number' }),
    cae: text('cae'),
    caeVencimiento: date('cae_vencimiento', { mode: 'string' }),
    estadoFiscal: estadoFiscal('estado_fiscal').notNull().default('no_fiscal'),
    observacionesFiscales: text('observaciones_fiscales'),
    intentosFiscales: integer('intentos_fiscales').notNull().default(0),
    clienteDocTipo: integer('cliente_doc_tipo'),
    clienteDocNro: text('cliente_doc_nro'),
    ...sincronizable,
  },
  (t) => [
    claveComercio('ventas', t),
    fkComercio('ventas_sede_fk', t, t.sedeId, sedes),
    fkComercio('ventas_caja_fk', t, t.cajaId, cajas),
    fkComercio('ventas_turno_fk', t, t.turnoId, turnos),
    fkComercio('ventas_perfil_fk', t, t.perfilId, perfiles),
    check('ventas_total_chk', sql`${t.total} = ${t.subtotal} - ${t.descuento}`),
    uniqueIndex('ventas_numero_key').on(t.cajaId, t.numero),
    index('ventas_comercio_fecha_idx').on(t.comercioId, t.fecha.desc()),
    index('ventas_sede_fecha_idx').on(t.comercioId, t.sedeId, t.fecha.desc()),
    index('ventas_turno_idx').on(t.turnoId),
  ],
)

export const ventaItems = pgTable(
  'venta_items',
  {
    id: uuid('id').primaryKey(),
    comercioId: comercioId(),
    ventaId: uuid('venta_id').notNull(),
    productoId: uuid('producto_id'),
    descripcion: text('descripcion').notNull(),
    /** Thousandths. */
    cantidad: integer('cantidad').notNull(),
    unidadVenta: unidadVenta('unidad_venta').notNull(),
    precioUnitario: centavos('precio_unitario').notNull(),
    precioOriginal: centavos('precio_original'),
    alicuotaIvaBps: integer('alicuota_iva_bps').notNull(),
    descuento: centavos('descuento').notNull().default(0),
    subtotal: centavos('subtotal').notNull(),
    orden: integer('orden').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    fkComercio('venta_items_venta_fk', t, t.ventaId, ventas),
    fkComercio('venta_items_producto_fk', t, t.productoId, productos),
    check('venta_items_cantidad_chk', sql`${t.cantidad} > 0`),
    index('venta_items_venta_idx').on(t.ventaId),
    index('venta_items_producto_idx').on(t.productoId),
  ],
)

export const ventaPagos = pgTable(
  'venta_pagos',
  {
    id: uuid('id').primaryKey(),
    comercioId: comercioId(),
    ventaId: uuid('venta_id').notNull(),
    medio: medioPago('medio').notNull(),
    monto: centavos('monto').notNull(),
    vuelto: centavos('vuelto').notNull().default(0),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    fkComercio('venta_pagos_venta_fk', t, t.ventaId, ventas),
    check('venta_pagos_monto_chk', sql`${t.monto} > 0 and ${t.vuelto} >= 0`),
    index('venta_pagos_venta_idx').on(t.ventaId),
  ],
)

/** Purchases (panel). They update the product cost and generate one envío per sede. */
export const compras = pgTable(
  'compras',
  {
    id: uuid('id').primaryKey(),
    comercioId: comercioId(),
    proveedorId: uuid('proveedor_id'),
    numeroComprobante: text('numero_comprobante'),
    /** Date of the supplier's invoice. */
    fecha: date('fecha', { mode: 'string' }).notNull(),
    total: centavos('total').notNull(),
    perfilId: uuid('perfil_id').notNull(),
    notas: text('notas'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    claveComercio('compras', t),
    fkComercio('compras_proveedor_fk', t, t.proveedorId, proveedores),
    fkComercio('compras_perfil_fk', t, t.perfilId, perfiles),
    index('compras_comercio_fecha_idx').on(t.comercioId, t.fecha.desc()),
  ],
)

/**
 * Append-only record that a purchase was voided from the panel (compras is append-only, so
 * the void can't live as a column on it). The stock impact is reversed with `ajuste`
 * movements at the same time; the product cost is left as the purchase set it.
 */
export const comprasAnuladas = pgTable(
  'compras_anuladas',
  {
    id: uuid('id').primaryKey(),
    comercioId: comercioId(),
    compraId: uuid('compra_id').notNull(),
    perfilId: uuid('perfil_id').notNull(),
    motivo: text('motivo'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    claveComercio('compras_anuladas', t),
    fkComercio('compras_anuladas_compra_fk', t, t.compraId, compras),
    fkComercio('compras_anuladas_perfil_fk', t, t.perfilId, perfiles),
    uniqueIndex('compras_anuladas_compra_key').on(t.comercioId, t.compraId),
  ],
)

export const compraItems = pgTable(
  'compra_items',
  {
    id: uuid('id').primaryKey(),
    comercioId: comercioId(),
    compraId: uuid('compra_id').notNull(),
    productoId: uuid('producto_id').notNull(),
    /** Thousandths. */
    cantidad: integer('cantidad').notNull(),
    costoUnitario: centavos('costo_unitario').notNull(),
    subtotal: centavos('subtotal').notNull(),
  },
  (t) => [
    fkComercio('compra_items_compra_fk', t, t.compraId, compras),
    fkComercio('compra_items_producto_fk', t, t.productoId, productos),
    check('compra_items_cantidad_chk', sql`${t.cantidad} > 0 and ${t.costoUnitario} >= 0`),
    index('compra_items_compra_idx').on(t.compraId),
  ],
)

/**
 * Stock sent to a sede, from a compra or by hand. Pulled by the cajas of that sede; the
 * stock enters only when one of them receives it (`recepciones`).
 */
export const envios = pgTable(
  'envios',
  {
    id: uuid('id').primaryKey(),
    comercioId: comercioId(),
    sedeId: uuid('sede_id').notNull(),
    /** Per comercio, shown as "Envío N". */
    numero: integer('numero').notNull(),
    compraId: uuid('compra_id'),
    estado: estadoEnvio('estado').notNull().default('pendiente'),
    notas: text('notas'),
    perfilId: uuid('perfil_id').notNull(),
    recibidoEn: ts('recibido_en'),
    recibidoPor: uuid('recibido_por'),
    ...sincronizable,
    ...cambioTx,
  },
  (t) => [
    claveComercio('envios', t),
    fkComercio('envios_sede_fk', t, t.sedeId, sedes),
    fkComercio('envios_compra_fk', t, t.compraId, compras),
    fkComercio('envios_perfil_fk', t, t.perfilId, perfiles),
    fkComercio('envios_recibido_por_fk', t, t.recibidoPor, perfiles),
    uniqueIndex('envios_numero_key').on(t.comercioId, t.numero),
    index('envios_sede_cambio_idx').on(t.comercioId, t.sedeId, t.cambioTx),
  ],
)

export const envioItems = pgTable(
  'envio_items',
  {
    id: uuid('id').primaryKey(),
    comercioId: comercioId(),
    /** Copied from the envío so the pull can filter by sede without a join. */
    sedeId: uuid('sede_id').notNull(),
    envioId: uuid('envio_id').notNull(),
    productoId: uuid('producto_id').notNull(),
    /** Thousandths sent. */
    cantidad: integer('cantidad').notNull(),
    costoUnitario: centavos('costo_unitario'),
    createdAt: ts('created_at').notNull().defaultNow(),
    ...cambioTx,
  },
  (t) => [
    fkComercio('envio_items_envio_fk', t, t.envioId, envios),
    fkComercio('envio_items_producto_fk', t, t.productoId, productos),
    fkComercio('envio_items_sede_fk', t, t.sedeId, sedes),
    check('envio_items_cantidad_chk', sql`${t.cantidad} > 0`),
    index('envio_items_envio_idx').on(t.envioId),
    index('envio_items_sede_cambio_idx').on(t.comercioId, t.sedeId, t.cambioTx),
  ],
)

/**
 * Append-only: a caja received an envío. One per envío (two cajas receiving the same one
 * offline: the second is rejected, and so are its stock movements, which point here).
 * Inserting it marks the envío as received.
 */
export const recepciones = pgTable(
  'recepciones',
  {
    id: uuid('id').primaryKey(),
    ...deCaja(),
    envioId: uuid('envio_id').notNull(),
    perfilId: uuid('perfil_id').notNull(),
    notas: text('notas'),
    createdAt: ts('created_at').notNull(),
    ...cambioTx,
  },
  (t) => [
    claveComercio('recepciones', t),
    fkComercio('recepciones_envio_fk', t, t.envioId, envios),
    fkComercio('recepciones_sede_fk', t, t.sedeId, sedes),
    fkComercio('recepciones_caja_fk', t, t.cajaId, cajas),
    fkComercio('recepciones_perfil_fk', t, t.perfilId, perfiles),
    uniqueIndex('recepciones_envio_key').on(t.envioId),
    index('recepciones_sede_cambio_idx').on(t.comercioId, t.sedeId, t.cambioTx),
  ],
)

/** Append-only: stock per sede = SUM(cantidad). Pulled by every caja of the sede. */
export const movimientosStock = pgTable(
  'movimientos_stock',
  {
    id: uuid('id').primaryKey(),
    comercioId: comercioId(),
    productoId: uuid('producto_id').notNull(),
    sedeId: uuid('sede_id').notNull(),
    tipo: tipoMovimientoStock('tipo').notNull(),
    /** Thousandths, signed. */
    cantidad: integer('cantidad').notNull(),
    costoUnitario: centavos('costo_unitario'),
    motivo: text('motivo'),
    ventaId: uuid('venta_id'),
    compraId: uuid('compra_id'),
    /** The reception that brought this stock in (tipo recepcion). */
    recepcionId: uuid('recepcion_id'),
    perfilId: uuid('perfil_id'),
    /** Null when it doesn't come from a caja (panel). */
    cajaId: uuid('caja_id'),
    createdAt: ts('created_at').notNull(),
    ...cambioTx,
  },
  (t) => [
    fkComercio('movimientos_stock_producto_fk', t, t.productoId, productos),
    fkComercio('movimientos_stock_sede_fk', t, t.sedeId, sedes),
    fkComercio('movimientos_stock_venta_fk', t, t.ventaId, ventas),
    fkComercio('movimientos_stock_compra_fk', t, t.compraId, compras),
    fkComercio('movimientos_stock_recepcion_fk', t, t.recepcionId, recepciones),
    fkComercio('movimientos_stock_perfil_fk', t, t.perfilId, perfiles),
    fkComercio('movimientos_stock_caja_fk', t, t.cajaId, cajas),
    check('movimientos_stock_cantidad_chk', sql`${t.cantidad} <> 0`),
    check(
      'movimientos_stock_motivo_chk',
      sql`${t.tipo} not in ('ajuste', 'merma') or length(trim(coalesce(${t.motivo}, ''))) > 0`,
    ),
    // ::text: 'recepcion' is added to the enum in the same migration.
    check(
      'movimientos_stock_recepcion_chk',
      sql`(${t.tipo}::text = 'recepcion') = (${t.recepcionId} is not null)`,
    ),
    index('movimientos_stock_sede_cambio_idx').on(t.comercioId, t.sedeId, t.cambioTx),
    index('movimientos_stock_producto_idx').on(t.comercioId, t.sedeId, t.productoId),
  ],
)

/** Append-only: a sale (or part of it) signed for and paid later. Pulled by every caja. */
export const vales = pgTable(
  'vales',
  {
    id: uuid('id').primaryKey(),
    ...deCaja(),
    ventaId: uuid('venta_id').notNull(),
    /** The sale's ticket number, printed on the signed paper. */
    numero: text('numero').notNull(),
    perfilId: uuid('perfil_id').notNull(),
    monto: centavos('monto').notNull(),
    createdAt: ts('created_at').notNull(),
    ...cambioTx,
  },
  (t) => [
    claveComercio('vales', t),
    fkComercio('vales_sede_fk', t, t.sedeId, sedes),
    fkComercio('vales_caja_fk', t, t.cajaId, cajas),
    fkComercio('vales_venta_fk', t, t.ventaId, ventas),
    fkComercio('vales_perfil_fk', t, t.perfilId, perfiles),
    check('vales_monto_chk', sql`${t.monto} > 0`),
    uniqueIndex('vales_venta_key').on(t.ventaId),
    index('vales_cambio_idx').on(t.comercioId, t.cambioTx),
  ],
)

/**
 * Append-only: a payment of a vale, in the shift of the caja that charged it. Not checked
 * against what's owed here: two cajas offline may both charge it, and the money is real.
 */
export const cobrosVale = pgTable(
  'cobros_vale',
  {
    id: uuid('id').primaryKey(),
    ...deCaja(),
    valeId: uuid('vale_id').notNull(),
    turnoId: uuid('turno_id').notNull(),
    perfilId: uuid('perfil_id').notNull(),
    medio: medioPago('medio').notNull(),
    monto: centavos('monto').notNull(),
    createdAt: ts('created_at').notNull(),
    ...cambioTx,
  },
  (t) => [
    fkComercio('cobros_vale_vale_fk', t, t.valeId, vales),
    fkComercio('cobros_vale_sede_fk', t, t.sedeId, sedes),
    fkComercio('cobros_vale_caja_fk', t, t.cajaId, cajas),
    fkComercio('cobros_vale_turno_fk', t, t.turnoId, turnos),
    fkComercio('cobros_vale_perfil_fk', t, t.perfilId, perfiles),
    // ::text: the enum value 'vale' is added in the same migration (can't be used there yet).
    check('cobros_vale_monto_chk', sql`${t.monto} > 0 and ${t.medio}::text <> 'vale'`),
    index('cobros_vale_vale_idx').on(t.valeId),
    index('cobros_vale_cambio_idx').on(t.comercioId, t.cambioTx),
  ],
)

// ---------------------------------------------------------------------------
// Facturación electrónica (ARCA). Solo el servidor escribe estas tablas.
// ---------------------------------------------------------------------------

/** Certificate + private key (encrypted with ENCRYPTION_KEY) of a CUIT, per environment. */
export const arcaCertificados = pgTable(
  'arca_certificados',
  {
    id: id(),
    comercioId: comercioId(),
    cuit: text('cuit').notNull(),
    ambiente: ambienteArca('ambiente').notNull(),
    certPem: text('cert_pem').notNull(),
    /** cifrar(keyPem, ENCRYPTION_KEY, `arca:<comercio>:<cuit>:<ambiente>`). */
    keyCifrada: text('key_cifrada').notNull(),
    sujeto: text('sujeto').notNull(),
    validoDesde: ts('valido_desde').notNull(),
    validoHasta: ts('valido_hasta').notNull(),
    perfilId: uuid('perfil_id').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('arca_certificados_cuit_chk', sql`${t.cuit} ~ '^[0-9]{11}$'`),
    uniqueIndex('arca_certificados_cuit_key').on(t.comercioId, t.cuit, t.ambiente),
    fkComercio('arca_certificados_perfil_fk', t, t.perfilId, perfiles),
  ],
)

/**
 * WSAA access ticket (TA), reused until it expires: ARCA refuses a new one while one is
 * valid. Token and sign encrypted like the key.
 */
export const arcaTokens = pgTable(
  'arca_tokens',
  {
    comercioId: comercioId(),
    cuit: text('cuit').notNull(),
    ambiente: ambienteArca('ambiente').notNull(),
    servicio: text('servicio').notNull(),
    tokenCifrado: text('token_cifrado').notNull(),
    signCifrado: text('sign_cifrado').notNull(),
    expira: ts('expira').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.comercioId, t.cuit, t.ambiente, t.servicio] })],
)

/**
 * One row per (CUIT, environment, point of sale, type): a lease that serializes the
 * numbering of that sequence (the request to ARCA happens with the lease held).
 */
export const arcaSecuencias = pgTable(
  'arca_secuencias',
  {
    cuit: text('cuit').notNull(),
    ambiente: ambienteArca('ambiente').notNull(),
    puntoVenta: integer('punto_venta').notNull(),
    tipo: integer('tipo').notNull(),
    bloqueadoHasta: ts('bloqueado_hasta'),
  },
  (t) => [primaryKey({ columns: [t.cuit, t.ambiente, t.puntoVenta, t.tipo] })],
)

/** An invoice or credit note of a sale. Comes down to the cajas of the sede (to print it). */
export const comprobantes = pgTable(
  'comprobantes',
  {
    id: id(),
    comercioId: comercioId(),
    sedeId: uuid('sede_id').notNull(),
    cajaId: uuid('caja_id').notNull(),
    ventaId: uuid('venta_id').notNull(),
    /** A credit note: the invoice it cancels. */
    asociadoId: uuid('asociado_id'),
    ambiente: ambienteArca('ambiente').notNull(),
    cuit: text('cuit').notNull(),
    puntoVenta: integer('punto_venta').notNull(),
    tipo: integer('tipo').notNull(),
    /** Reserved when the request goes out; null while pending. */
    numero: integer('numero'),
    /** Voucher date (yyyy-mm-dd, Argentina), set when requested. */
    fecha: date('fecha', { mode: 'string' }),
    total: centavos('total').notNull(),
    neto: centavos('neto').notNull(),
    iva: centavos('iva').notNull(),
    /** [{ alicuotaIvaBps, idArca, base, iva }] (empty for C). */
    alicuotas: jsonb('alicuotas').notNull(),
    estado: estadoComprobante('estado').notNull().default('pendiente'),
    cae: text('cae'),
    caeVencimiento: date('cae_vencimiento', { mode: 'string' }),
    /** ARCA observations or the last error, for the panel. */
    observaciones: text('observaciones'),
    intentos: integer('intentos').notNull().default(0),
    proximoIntento: ts('proximo_intento'),
    autorizadoEn: ts('autorizado_en'),
    ...sincronizable,
    ...cambioTx,
  },
  (t) => [
    claveComercio('comprobantes', t),
    fkComercio('comprobantes_sede_fk', t, t.sedeId, sedes),
    fkComercio('comprobantes_caja_fk', t, t.cajaId, cajas),
    fkComercio('comprobantes_venta_fk', t, t.ventaId, ventas),
    foreignKey({
      name: 'comprobantes_asociado_fk',
      columns: [t.comercioId, t.asociadoId],
      foreignColumns: [t.comercioId, t.id],
    }),
    check('comprobantes_tipo_chk', sql`${t.tipo} in (1, 3, 6, 8, 11, 13)`),
    check(
      'comprobantes_autorizado_chk',
      sql`(${t.estado} = 'autorizado') = (${t.cae} is not null)`,
    ),
    check(
      'comprobantes_numero_chk',
      sql`${t.estado} not in ('en_proceso', 'autorizado') or (${t.numero} is not null and ${t.fecha} is not null)`,
    ),
    // One invoice per sale and one credit note per invoice.
    uniqueIndex('comprobantes_factura_key')
      .on(t.ventaId)
      .where(sql`${t.asociadoId} is null`),
    uniqueIndex('comprobantes_nota_credito_key')
      .on(t.asociadoId)
      .where(sql`${t.asociadoId} is not null`),
    uniqueIndex('comprobantes_numero_key')
      .on(t.cuit, t.ambiente, t.puntoVenta, t.tipo, t.numero)
      .where(sql`${t.estado} = 'autorizado'`),
    index('comprobantes_pendientes_idx')
      .on(t.comercioId, t.createdAt)
      .where(sql`${t.estado} in ('pendiente', 'en_proceso')`),
    index('comprobantes_sede_cambio_idx').on(t.comercioId, t.sedeId, t.cambioTx),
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

/**
 * Single-use MFA recovery codes (panel): for signing in when the authenticator app is lost.
 * Only the SHA-256 of each code is stored; `usadoEn` marks a code as spent.
 */
export const codigosRecuperacion = pgTable(
  'codigos_recuperacion',
  {
    id: id(),
    perfilId: uuid('perfil_id')
      .notNull()
      .references(() => perfiles.id, { onDelete: 'cascade' }),
    codigoHash: text('codigo_hash').notNull(),
    usadoEn: ts('usado_en'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('codigos_recuperacion_perfil_idx').on(t.perfilId),
    uniqueIndex('codigos_recuperacion_hash_key').on(t.codigoHash),
  ],
)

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

export interface EstadoColaCaja {
  pendientes: number
  conError: number
  ultimoError: string | null
  erroresPull: number
  ultimoErrorPull: string | null
}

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
    /**
     * What the caja reports with each pull (null: an app older than 0.8.1): changes not
     * uploaded yet, how many the server rejected (with the latest reason) and how many
     * downloaded rows it couldn't apply.
     */
    estadoCola: jsonb('estado_cola').$type<EstadoColaCaja>(),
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
    turnoId: uuid('turno_id'),
    tipo: tipoEventoSeguridad('tipo').notNull(),
    detalle: jsonb('detalle').notNull().default({}),
    /** Caja clock. */
    ocurridoEn: ts('ocurrido_en').notNull(),
    /** Received by the server. */
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    fkComercio('eventos_seguridad_turno_fk', t, t.turnoId, turnos),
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
