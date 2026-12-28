/**
 * Local SQLite schema (offline mirror). Source of truth for `drizzle-kit generate`,
 * which writes the SQL migrations into `src-tauri/migrations/` (applied by Rust at startup).
 *
 * Conventions (PROJECT_SPEC §3 / §5):
 *  - No `comercio_id`: each local DB belongs to exactly one comercio. The server adds it
 *    from the authenticated session when syncing (the API rejects it from clients).
 *  - ids: UUID v7 generated on the client (text).
 *  - Timestamps: ISO-8601 UTC text (`2026-11-18T12:00:00.000Z`), sortable as text.
 *  - Money: integer cents. Quantities: integer thousandths. Percentages: basis points.
 *  - Booleans: integer 0/1.
 *  - Synced catalog tables carry created_at/updated_at/deleted_at/version; append-only
 *    tables (stock movements, events, price history) only created_at.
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
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  sqliteView,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

const nowIso = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`

const id = () => text('id').primaryKey()
const bool = (name: string) => integer(name, { mode: 'boolean' })

/** Columns shared by every synced (mutable) table. */
const sincronizable = {
  createdAt: text('created_at').notNull().default(nowIso),
  updatedAt: text('updated_at').notNull().default(nowIso),
  deletedAt: text('deleted_at'),
  version: integer('version').notNull().default(1),
}

const enumCheck = (name: string, column: string, values: readonly string[]) =>
  check(name, sql.raw(`${column} in (${values.map((v) => `'${v}'`).join(', ')})`))

// ---------------------------------------------------------------------------
// Catálogo (en la Fase 2 baja del servidor)
// ---------------------------------------------------------------------------

export const comercio = sqliteTable(
  'comercio',
  {
    id: id(),
    razonSocial: text('razon_social').notNull(),
    /** Fiscal data is optional until the admin configures ARCA (varies per client). */
    cuit: text('cuit'),
    condicionIva: text('condicion_iva', { enum: CONDICIONES_IVA }),
    ingresosBrutos: text('ingresos_brutos'),
    domicilio: text('domicilio'),
    inicioActividades: text('inicio_actividades'),
    puntoVenta: integer('punto_venta'),
    ...sincronizable,
  },
  (t) => [
    check(
      'comercio_cuit_chk',
      sql`${t.cuit} is null or (length(${t.cuit}) = 11 and ${t.cuit} not glob '*[^0-9]*')`,
    ),
    enumCheck('comercio_condicion_iva_chk', 'condicion_iva', CONDICIONES_IVA),
  ],
)

/** Sedes of the comercio. The code identifies tickets across sedes (CAM-C03-000123). */
export const sedes = sqliteTable(
  'sedes',
  {
    id: id(),
    nombre: text('nombre').notNull(),
    codigo: text('codigo').notNull(),
    domicilio: text('domicilio'),
    activa: bool('activa').notNull().default(true),
    /** Fiscal data of the sede when it is its own taxpayer; null → the comercio's. */
    razonSocial: text('razon_social'),
    cuit: text('cuit'),
    condicionIva: text('condicion_iva', { enum: CONDICIONES_IVA }),
    ingresosBrutos: text('ingresos_brutos'),
    inicioActividades: text('inicio_actividades'),
    /** ARCA point of sale (RECE / web services) of this sede. */
    puntoVenta: integer('punto_venta'),
    /** Set by the server (panel → Facturación): sales from then on are invoiced. */
    facturacionDesde: text('facturacion_desde'),
    ...sincronizable,
  },
  (t) => [
    check(
      'sedes_cuit_chk',
      sql`${t.cuit} is null or (length(${t.cuit}) = 11 and ${t.cuit} not glob '*[^0-9]*')`,
    ),
    enumCheck('sedes_condicion_iva_chk', 'condicion_iva', CONDICIONES_IVA),
    check(
      'sedes_punto_venta_chk',
      sql`${t.puntoVenta} is null or ${t.puntoVenta} between 1 and 99998`,
    ),
    uniqueIndex('sedes_nombre_uq')
      .on(sql`lower(${t.nombre})`)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('sedes_codigo_uq')
      .on(t.codigo)
      .where(sql`${t.deletedAt} is null`),
  ],
)

/** Cash registers of each sede. One PC = one caja (see `vinculacion`). */
export const cajas = sqliteTable(
  'cajas',
  {
    id: id(),
    sedeId: text('sede_id')
      .notNull()
      .references(() => sedes.id),
    nombre: text('nombre').notNull(),
    /** Unique per sede; printed on tickets (CAM-C03-000123). */
    numero: integer('numero').notNull(),
    versionApp: text('version_app'),
    ultimoSync: text('ultimo_sync'),
    ...sincronizable,
  },
  (t) => [
    uniqueIndex('cajas_nombre_uq')
      .on(t.sedeId, sql`lower(${t.nombre})`)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('cajas_numero_uq')
      .on(t.sedeId, t.numero)
      .where(sql`${t.deletedAt} is null`),
  ],
)

export const perfiles = sqliteTable(
  'perfiles',
  {
    id: id(),
    userId: text('user_id'),
    nombre: text('nombre').notNull(),
    rol: text('rol', { enum: ROLES }).notNull(),
    pinHash: text('pin_hash').notNull(),
    activo: bool('activo').notNull().default(true),
    ...sincronizable,
  },
  (t) => [
    enumCheck('perfiles_rol_chk', 'rol', ROLES),
    uniqueIndex('perfiles_nombre_uq')
      .on(sql`lower(${t.nombre})`)
      .where(sql`${t.deletedAt} is null`),
  ],
)

/** Sedes of encargados and cajeros (admin and dueño access every sede without rows). */
export const perfilSedes = sqliteTable(
  'perfil_sedes',
  {
    id: id(),
    perfilId: text('perfil_id')
      .notNull()
      .references(() => perfiles.id),
    sedeId: text('sede_id')
      .notNull()
      .references(() => sedes.id),
    ...sincronizable,
  },
  (t) => [
    uniqueIndex('perfil_sedes_uq')
      .on(t.perfilId, t.sedeId)
      .where(sql`${t.deletedAt} is null`),
    index('perfil_sedes_sede_idx').on(t.sedeId),
  ],
)

export const categorias = sqliteTable(
  'categorias',
  {
    id: id(),
    nombre: text('nombre').notNull(),
    ...sincronizable,
  },
  (t) => [
    uniqueIndex('categorias_nombre_uq')
      .on(sql`lower(${t.nombre})`)
      .where(sql`${t.deletedAt} is null`),
  ],
)

export const proveedores = sqliteTable(
  'proveedores',
  {
    id: id(),
    nombre: text('nombre').notNull(),
    cuit: text('cuit'),
    telefono: text('telefono'),
    email: text('email'),
    notas: text('notas'),
    ...sincronizable,
  },
  (t) => [
    uniqueIndex('proveedores_nombre_uq')
      .on(sql`lower(${t.nombre})`)
      .where(sql`${t.deletedAt} is null`),
  ],
)

export const productos = sqliteTable(
  'productos',
  {
    id: id(),
    nombre: text('nombre').notNull(),
    categoriaId: text('categoria_id').references(() => categorias.id),
    proveedorId: text('proveedor_id').references(() => proveedores.id),
    unidadVenta: text('unidad_venta', { enum: UNIDADES_VENTA }).notNull().default('unidad'),
    /** Cents. */
    costo: integer('costo').notNull().default(0),
    /** Basis points over cost. */
    margenBps: integer('margen_bps'),
    /** Cents, final consumer price (IVA included). */
    precioVenta: integer('precio_venta').notNull(),
    alicuotaIvaBps: integer('alicuota_iva_bps').notNull().default(2100),
    /** Thousandths. */
    stockMinimo: integer('stock_minimo').notNull().default(0),
    controlaStock: bool('controla_stock').notNull().default(true),
    activo: bool('activo').notNull().default(true),
    /** Who created it (null for products from before multi-sede or from the server). */
    creadoPor: text('creado_por').references(() => perfiles.id),
    /**
     * Created by an encargado: enabled only in their sede until a dueño/admin reviews it
     * (enable in other sedes, adjust the general price, drop the sede's own price).
     */
    revisionPendiente: bool('revision_pendiente').notNull().default(false),
    ...sincronizable,
  },
  (t) => [
    enumCheck('productos_unidad_chk', 'unidad_venta', UNIDADES_VENTA),
    check('productos_precio_chk', sql`${t.precioVenta} >= 0 and ${t.costo} >= 0`),
    index('productos_categoria_idx').on(t.categoriaId),
    index('productos_updated_idx').on(t.updatedAt),
    index('productos_revision_idx')
      .on(t.revisionPendiente)
      .where(sql`${t.revisionPendiente} = 1`),
  ],
)

/**
 * Per-sede values. No row = enabled with the general values; a row only exists when
 * something differs (disabled, own price, own min stock).
 */
export const productoSede = sqliteTable(
  'producto_sede',
  {
    id: id(),
    productoId: text('producto_id')
      .notNull()
      .references(() => productos.id),
    sedeId: text('sede_id')
      .notNull()
      .references(() => sedes.id),
    habilitado: bool('habilitado').notNull().default(true),
    /** Cents; null = general price. */
    precioVenta: integer('precio_venta'),
    /** Thousandths; null = general min stock. */
    stockMinimo: integer('stock_minimo'),
    ...sincronizable,
  },
  (t) => [
    uniqueIndex('producto_sede_uq')
      .on(t.productoId, t.sedeId)
      .where(sql`${t.deletedAt} is null`),
    index('producto_sede_sede_idx').on(t.sedeId),
    check(
      'producto_sede_valores_chk',
      sql`(${t.precioVenta} is null or ${t.precioVenta} >= 0) and (${t.stockMinimo} is null or ${t.stockMinimo} >= 0)`,
    ),
  ],
)

/** Barcodes: a product can have several; each code is unique among live rows. */
export const productoCodigos = sqliteTable(
  'producto_codigos',
  {
    id: id(),
    productoId: text('producto_id')
      .notNull()
      .references(() => productos.id),
    codigo: text('codigo').notNull(),
    ...sincronizable,
  },
  (t) => [
    uniqueIndex('producto_codigos_codigo_uq')
      .on(t.codigo)
      .where(sql`${t.deletedAt} is null`),
    index('producto_codigos_producto_idx').on(t.productoId),
  ],
)

/** Append-only. */
export const historialPrecios = sqliteTable(
  'historial_precios',
  {
    id: id(),
    productoId: text('producto_id')
      .notNull()
      .references(() => productos.id),
    /** Null = general price; otherwise the sede's own price. */
    sedeId: text('sede_id').references(() => sedes.id),
    precioAnterior: integer('precio_anterior'),
    precioNuevo: integer('precio_nuevo').notNull(),
    costoAnterior: integer('costo_anterior'),
    costoNuevo: integer('costo_nuevo'),
    perfilId: text('perfil_id').references(() => perfiles.id),
    motivo: text('motivo'),
    /** Groups a bulk price update. */
    loteId: text('lote_id'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('historial_precios_producto_idx').on(t.productoId, t.createdAt)],
)

// ---------------------------------------------------------------------------
// Operación (en la Fase 2 sube al servidor vía outbox)
// ---------------------------------------------------------------------------

export { ESTADOS_TURNO }

/**
 * A cash shift of ONE user in one caja (several per day). Only its owner (`perfil_id`)
 * sells in it. Opening amount comes suggested by the previous shift's `efectivo_dejado`.
 */
export const turnos = sqliteTable(
  'turnos',
  {
    id: id(),
    sedeId: text('sede_id')
      .notNull()
      .references(() => sedes.id),
    cajaId: text('caja_id')
      .notNull()
      .references(() => cajas.id),
    /** Sequential per caja (Turno #12). */
    numero: integer('numero').notNull(),
    /** Owner of the shift: the only one who sells in it. */
    perfilId: text('perfil_id')
      .notNull()
      .references(() => perfiles.id),
    abiertoEn: text('abierto_en').notNull().default(nowIso),
    /** Cash left by the previous shift of this caja (null if there was none). */
    montoSugerido: integer('monto_sugerido'),
    /** Cash confirmed at opening. */
    montoInicial: integer('monto_inicial').notNull().default(0),
    /** monto_inicial − monto_sugerido (0 without suggestion). */
    diferenciaApertura: integer('diferencia_apertura').notNull().default(0),
    motivoDiferenciaApertura: text('motivo_diferencia_apertura'),
    estado: text('estado', { enum: ESTADOS_TURNO }).notNull().default('abierto'),
    cerradoEn: text('cerrado_en'),
    /** Who did the closing count (the owner, or another user on a forced close). */
    perfilCierreId: text('perfil_cierre_id').references(() => perfiles.id),
    cierreForzado: bool('cierre_forzado').notNull().default(false),
    /** Encargado/dueño/admin whose PIN authorized a forced close made by a cajero. */
    autorizadoCierrePor: text('autorizado_cierre_por').references(() => perfiles.id),
    /** Sum over medios of (declarado − calculado), cents. */
    diferencia: integer('diferencia'),
    /** Cash left in the drawer for the next shift. */
    efectivoDejado: integer('efectivo_dejado'),
    ...sincronizable,
  },
  (t) => [
    enumCheck('turnos_estado_chk', 'estado', ESTADOS_TURNO),
    check(
      'turnos_montos_chk',
      sql`${t.montoInicial} >= 0 and coalesce(${t.efectivoDejado}, 0) >= 0`,
    ),
    uniqueIndex('turnos_numero_uq').on(t.cajaId, t.numero),
    // At most one open shift per caja.
    uniqueIndex('turnos_abierto_uq')
      .on(t.cajaId)
      .where(sql`${t.estado} = 'abierto'`),
    index('turnos_perfil_idx').on(t.perfilId, t.abiertoEn),
    index('turnos_caja_abierto_en_idx').on(t.cajaId, t.abiertoEn),
  ],
)

/**
 * Closing count per payment method (blind: declared before seeing the expected amount).
 * Cash is always counted; other methods are optional (`contado = false` → declarado =
 * calculado). Never edited after the shift is closed.
 */
export const arqueosCaja = sqliteTable(
  'arqueos_caja',
  {
    id: id(),
    turnoId: text('turno_id')
      .notNull()
      .references(() => turnos.id),
    medio: text('medio', { enum: MEDIOS_PAGO }).notNull(),
    calculado: integer('calculado').notNull(),
    declarado: integer('declarado').notNull(),
    /** false = not declared by the user (non-cash medios): declarado copies calculado. */
    contado: bool('contado').notNull().default(true),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [
    enumCheck('arqueos_caja_medio_chk', 'medio', MEDIOS_PAGO),
    uniqueIndex('arqueos_caja_turno_medio_uq').on(t.turnoId, t.medio),
  ],
)

/**
 * Cash withdrawals / deposits during a shift. `retiro_cierre` = cash taken at closing
 * (counted − left for the next shift). Append-only.
 */
export const movimientosCaja = sqliteTable(
  'movimientos_caja',
  {
    id: id(),
    sedeId: text('sede_id')
      .notNull()
      .references(() => sedes.id),
    cajaId: text('caja_id')
      .notNull()
      .references(() => cajas.id),
    turnoId: text('turno_id')
      .notNull()
      .references(() => turnos.id),
    tipo: text('tipo', { enum: TIPOS_MOVIMIENTO_CAJA }).notNull(),
    monto: integer('monto').notNull(),
    motivo: text('motivo').notNull(),
    perfilId: text('perfil_id')
      .notNull()
      .references(() => perfiles.id),
    autorizadoPor: text('autorizado_por').references(() => perfiles.id),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [
    enumCheck('movimientos_caja_tipo_chk', 'tipo', TIPOS_MOVIMIENTO_CAJA),
    check('movimientos_caja_monto_chk', sql`${t.monto} > 0`),
    index('movimientos_caja_turno_idx').on(t.turnoId),
  ],
)

export { ESTADOS_FISCALES }

export const ventas = sqliteTable(
  'ventas',
  {
    id: id(),
    sedeId: text('sede_id')
      .notNull()
      .references(() => sedes.id),
    cajaId: text('caja_id')
      .notNull()
      .references(() => cajas.id),
    turnoId: text('turno_id')
      .notNull()
      .references(() => turnos.id),
    perfilId: text('perfil_id')
      .notNull()
      .references(() => perfiles.id),
    /** Internal sequential number per caja (ticket CAM-C03-000123). */
    numero: integer('numero').notNull(),
    fecha: text('fecha').notNull().default(nowIso),
    subtotal: integer('subtotal').notNull(),
    descuento: integer('descuento').notNull().default(0),
    total: integer('total').notNull(),
    estado: text('estado', { enum: ESTADOS_VENTA }).notNull().default('completada'),
    // Fiscal data (Fase 3). Fase 1 always 'no_fiscal'.
    tipoComprobante: integer('tipo_comprobante'),
    puntoVenta: integer('punto_venta'),
    numeroComprobante: integer('numero_comprobante'),
    cae: text('cae'),
    caeVencimiento: text('cae_vencimiento'),
    estadoFiscal: text('estado_fiscal', { enum: ESTADOS_FISCALES }).notNull().default('no_fiscal'),
    observacionesFiscales: text('observaciones_fiscales'),
    intentosFiscales: integer('intentos_fiscales').notNull().default(0),
    clienteDocTipo: integer('cliente_doc_tipo'),
    clienteDocNro: text('cliente_doc_nro'),
    ...sincronizable,
  },
  (t) => [
    enumCheck('ventas_estado_chk', 'estado', ESTADOS_VENTA),
    enumCheck('ventas_estado_fiscal_chk', 'estado_fiscal', ESTADOS_FISCALES),
    check('ventas_total_chk', sql`${t.total} = ${t.subtotal} - ${t.descuento}`),
    uniqueIndex('ventas_numero_uq').on(t.cajaId, t.numero),
    index('ventas_sede_fecha_idx').on(t.sedeId, t.fecha),
    index('ventas_turno_idx').on(t.turnoId),
    index('ventas_fecha_idx').on(t.fecha),
    index('ventas_estado_fiscal_idx').on(t.estadoFiscal),
  ],
)

export const ventaItems = sqliteTable(
  'venta_items',
  {
    id: id(),
    ventaId: text('venta_id')
      .notNull()
      .references(() => ventas.id),
    productoId: text('producto_id').references(() => productos.id),
    /** Snapshot of the product name at sale time. */
    descripcion: text('descripcion').notNull(),
    /** Thousandths. */
    cantidad: integer('cantidad').notNull(),
    unidadVenta: text('unidad_venta', { enum: UNIDADES_VENTA }).notNull(),
    /** Cents, snapshot. */
    precioUnitario: integer('precio_unitario').notNull(),
    /** Catalog price when it was overridden with F9 (null if not modified). */
    precioOriginal: integer('precio_original'),
    alicuotaIvaBps: integer('alicuota_iva_bps').notNull(),
    descuento: integer('descuento').notNull().default(0),
    /** round(cantidad × precio_unitario / 1000) − descuento. */
    subtotal: integer('subtotal').notNull(),
    orden: integer('orden').notNull(),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [
    check('venta_items_cantidad_chk', sql`${t.cantidad} > 0`),
    index('venta_items_venta_idx').on(t.ventaId),
    index('venta_items_producto_idx').on(t.productoId),
  ],
)

export const ventaPagos = sqliteTable(
  'venta_pagos',
  {
    id: id(),
    ventaId: text('venta_id')
      .notNull()
      .references(() => ventas.id),
    medio: text('medio', { enum: MEDIOS_PAGO }).notNull(),
    /** Amount applied to the sale, cents. */
    monto: integer('monto').notNull(),
    /** Change given back (cash only), cents. */
    vuelto: integer('vuelto').notNull().default(0),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [
    enumCheck('venta_pagos_medio_chk', 'medio', MEDIOS_PAGO),
    check('venta_pagos_monto_chk', sql`${t.monto} > 0 and ${t.vuelto} >= 0`),
    index('venta_pagos_venta_idx').on(t.ventaId),
  ],
)

export const compras = sqliteTable('compras', {
  id: id(),
  sedeId: text('sede_id')
    .notNull()
    .references(() => sedes.id),
  proveedorId: text('proveedor_id').references(() => proveedores.id),
  numeroComprobante: text('numero_comprobante'),
  fecha: text('fecha').notNull().default(nowIso),
  total: integer('total').notNull().default(0),
  perfilId: text('perfil_id')
    .notNull()
    .references(() => perfiles.id),
  notas: text('notas'),
  ...sincronizable,
})

export const compraItems = sqliteTable(
  'compra_items',
  {
    id: id(),
    compraId: text('compra_id')
      .notNull()
      .references(() => compras.id),
    productoId: text('producto_id')
      .notNull()
      .references(() => productos.id),
    cantidad: integer('cantidad').notNull(),
    costoUnitario: integer('costo_unitario').notNull(),
    subtotal: integer('subtotal').notNull(),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [
    check('compra_items_cantidad_chk', sql`${t.cantidad} > 0`),
    index('compra_items_compra_idx').on(t.compraId),
  ],
)

/**
 * Stock sent to this sede from the panel (compra or by hand). Comes down in the pull; the
 * stock enters when a caja receives it (`recepciones` + movements of tipo recepcion).
 */
export const envios = sqliteTable(
  'envios',
  {
    id: id(),
    sedeId: text('sede_id')
      .notNull()
      .references(() => sedes.id),
    numero: integer('numero').notNull(),
    /** The panel's purchase (not on the cajas). */
    compraId: text('compra_id'),
    estado: text('estado', { enum: ESTADOS_ENVIO }).notNull().default('pendiente'),
    notas: text('notas'),
    /** Who created it in the panel (no FK: may be a panel-only user). */
    perfilId: text('perfil_id').notNull(),
    recibidoEn: text('recibido_en'),
    recibidoPor: text('recibido_por'),
    ...sincronizable,
  },
  (t) => [
    enumCheck('envios_estado_chk', 'estado', ESTADOS_ENVIO),
    index('envios_sede_estado_idx').on(t.sedeId, t.estado),
  ],
)

export const envioItems = sqliteTable(
  'envio_items',
  {
    id: id(),
    sedeId: text('sede_id').notNull(),
    envioId: text('envio_id')
      .notNull()
      .references(() => envios.id),
    productoId: text('producto_id')
      .notNull()
      .references(() => productos.id),
    /** Thousandths sent. */
    cantidad: integer('cantidad').notNull(),
    costoUnitario: integer('costo_unitario'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [
    check('envio_items_cantidad_chk', sql`${t.cantidad} > 0`),
    index('envio_items_envio_idx').on(t.envioId),
  ],
)

/** Append-only: this sede received an envío (one per envío). */
export const recepciones = sqliteTable(
  'recepciones',
  {
    id: id(),
    envioId: text('envio_id')
      .notNull()
      .references(() => envios.id),
    sedeId: text('sede_id')
      .notNull()
      .references(() => sedes.id),
    cajaId: text('caja_id')
      .notNull()
      .references(() => cajas.id),
    perfilId: text('perfil_id').notNull(),
    notas: text('notas'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [uniqueIndex('recepciones_envio_uq').on(t.envioId)],
)

/** Append-only: stock = SUM(cantidad). Never updated, so no merge conflicts. */
export const movimientosStock = sqliteTable(
  'movimientos_stock',
  {
    id: id(),
    productoId: text('producto_id')
      .notNull()
      .references(() => productos.id),
    /** Stock is per sede: SUM(cantidad) grouped by (producto, sede). */
    sedeId: text('sede_id')
      .notNull()
      .references(() => sedes.id),
    tipo: text('tipo', { enum: TIPOS_MOVIMIENTO_STOCK }).notNull(),
    /** Thousandths, signed (+ in, − out). */
    cantidad: integer('cantidad').notNull(),
    costoUnitario: integer('costo_unitario'),
    motivo: text('motivo'),
    ventaId: text('venta_id').references(() => ventas.id),
    compraId: text('compra_id').references(() => compras.id),
    /** The reception that brought it in (tipo recepcion). */
    recepcionId: text('recepcion_id').references(() => recepciones.id),
    perfilId: text('perfil_id').references(() => perfiles.id),
    /** Null when it doesn't come from a register (e.g. the web panel). */
    cajaId: text('caja_id').references(() => cajas.id),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [
    enumCheck('movimientos_stock_tipo_chk', 'tipo', TIPOS_MOVIMIENTO_STOCK),
    check('movimientos_stock_cantidad_chk', sql`${t.cantidad} <> 0`),
    // Ajustes y mermas exigen motivo.
    check(
      'movimientos_stock_motivo_chk',
      sql`${t.tipo} not in ('ajuste', 'merma') or length(trim(coalesce(${t.motivo}, ''))) > 0`,
    ),
    index('movimientos_stock_producto_idx').on(t.productoId, t.createdAt),
    index('movimientos_stock_venta_idx').on(t.ventaId),
    index('movimientos_stock_sede_producto_idx').on(t.sedeId, t.productoId),
  ],
)

/**
 * Append-only: a sale (or part of it) the customer signed for and pays later. Synced to
 * every caja of the comercio, so it can be paid at any of them.
 */
export const vales = sqliteTable(
  'vales',
  {
    id: id(),
    /** The sale (no FK: a vale from another caja arrives without its sale). */
    ventaId: text('venta_id').notNull(),
    /** The sale's ticket number (numeroTicket), printed on the signed paper. */
    numero: text('numero').notNull(),
    sedeId: text('sede_id')
      .notNull()
      .references(() => sedes.id),
    cajaId: text('caja_id')
      .notNull()
      .references(() => cajas.id),
    perfilId: text('perfil_id')
      .notNull()
      .references(() => perfiles.id),
    /** Amount owed (cents). */
    monto: integer('monto').notNull(),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [
    check('vales_monto_chk', sql`${t.monto} > 0`),
    uniqueIndex('vales_venta_uq').on(t.ventaId),
    index('vales_created_idx').on(t.createdAt),
  ],
)

/** Append-only: a payment of a vale; the money comes into the shift where it was paid. */
export const cobrosVale = sqliteTable(
  'cobros_vale',
  {
    id: id(),
    valeId: text('vale_id')
      .notNull()
      .references(() => vales.id),
    sedeId: text('sede_id')
      .notNull()
      .references(() => sedes.id),
    cajaId: text('caja_id')
      .notNull()
      .references(() => cajas.id),
    /** Null when it comes from another PC (its shift isn't here). */
    turnoId: text('turno_id').references(() => turnos.id),
    perfilId: text('perfil_id')
      .notNull()
      .references(() => perfiles.id),
    medio: text('medio', { enum: MEDIOS_PAGO }).notNull(),
    monto: integer('monto').notNull(),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [
    enumCheck('cobros_vale_medio_chk', 'medio', MEDIOS_PAGO),
    check('cobros_vale_monto_chk', sql`${t.monto} > 0 and ${t.medio} <> 'vale'`),
    index('cobros_vale_vale_idx').on(t.valeId),
    index('cobros_vale_turno_idx').on(t.turnoId),
  ],
)

/** Append-only security/audit log (PIN attempts, removed items, cancellations, overrides). */
export const eventosSeguridad = sqliteTable(
  'eventos_seguridad',
  {
    id: id(),
    sedeId: text('sede_id')
      .notNull()
      .references(() => sedes.id),
    cajaId: text('caja_id')
      .notNull()
      .references(() => cajas.id),
    /** Shift the event belongs to (null when there's none, e.g. login). */
    turnoId: text('turno_id').references(() => turnos.id),
    perfilId: text('perfil_id').references(() => perfiles.id),
    autorizadoPor: text('autorizado_por').references(() => perfiles.id),
    tipo: text('tipo', { enum: TIPOS_EVENTO_SEGURIDAD }).notNull(),
    /** JSON: producto_id, descripcion, cantidad (milésimas), monto (centavos), venta_id… */
    detalle: text('detalle', { mode: 'json' })
      .notNull()
      .default(sql`'{}'`),
    ocurridoEn: text('ocurrido_en').notNull().default(nowIso),
  },
  (t) => [
    enumCheck('eventos_seguridad_tipo_chk', 'tipo', TIPOS_EVENTO_SEGURIDAD),
    index('eventos_seguridad_perfil_idx').on(t.perfilId, t.ocurridoEn),
    index('eventos_seguridad_tipo_idx').on(t.tipo, t.ocurridoEn),
    index('eventos_seguridad_turno_idx').on(t.turnoId),
  ],
)

// ---------------------------------------------------------------------------
// Solo locales
// ---------------------------------------------------------------------------

/** Changes waiting to be pushed to the server (Fase 2). Written in the same transaction. */
export const outbox = sqliteTable(
  'outbox',
  {
    id: id(),
    tabla: text('tabla').notNull(),
    entidadId: text('entidad_id').notNull(),
    /** Full row snapshot (JSON). */
    payload: text('payload', { mode: 'json' }).notNull(),
    createdAt: text('created_at').notNull().default(nowIso),
    intentos: integer('intentos').notNull().default(0),
    proximoIntentoEn: text('proximo_intento_en'),
    ultimoError: text('ultimo_error'),
    enviadoEn: text('enviado_en'),
  },
  (t) => [
    index('outbox_pendientes_idx')
      .on(t.createdAt)
      .where(sql`${t.enviadoEn} is null`),
  ],
)

/** PIN lockout state per caja (see @kiosco/shared pin.ts). */
export const pinEstado = sqliteTable('pin_estado', {
  cajaId: text('caja_id')
    .primaryKey()
    .references(() => cajas.id),
  fallosConsecutivos: integer('fallos_consecutivos').notNull().default(0),
  bloqueosConsecutivos: integer('bloqueos_consecutivos').notNull().default(0),
  /** Epoch ms. */
  bloqueadoHasta: integer('bloqueado_hasta'),
  ultimoIntento: integer('ultimo_intento'),
})

/**
 * Snapshot of the cart being built on this caja (one row per caja), rewritten on
 * every change. If the app dies with items in it, the next start audits a
 * `venta_cancelada` ("cierre inesperado") and offers to recover it. Never synced.
 */
export const carritoActual = sqliteTable('carrito_actual', {
  cajaId: text('caja_id')
    .primaryKey()
    .references(() => cajas.id),
  perfilId: text('perfil_id')
    .notNull()
    .references(() => perfiles.id),
  /** JSON of @kiosco/shared `Carrito`. */
  carrito: text('carrito', { mode: 'json' }).notNull(),
  /** Set when it was audited as cancelled after a crash: kept only to offer recovery. */
  canceladoEn: text('cancelado_en'),
  actualizadoEn: text('actualizado_en').notNull().default(nowIso),
})

/** Key/value settings. `ambito = comercio` will sync in Fase 2; `caja` stays on this PC. */
export const config = sqliteTable(
  'config',
  {
    clave: text('clave').primaryKey(),
    ambito: text('ambito', { enum: ['comercio', 'caja'] }).notNull(),
    valor: text('valor', { mode: 'json' }).notNull(),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  () => [enumCheck('config_ambito_chk', 'ambito', ['comercio', 'caja'])],
)

/**
 * Which caja this PC is (exactly one row, id = 1). Set by the first-run wizard; changed
 * only by an admin (revincular). In Fase 2 the linking also goes through the server.
 */
export const vinculacion = sqliteTable(
  'vinculacion',
  {
    id: integer('id').primaryKey(),
    cajaId: text('caja_id')
      .notNull()
      .references(() => cajas.id),
    sedeId: text('sede_id')
      .notNull()
      .references(() => sedes.id),
    vinculadaEn: text('vinculada_en').notNull().default(nowIso),
    /** Admin who linked it (null when it came from the multi-sede migration). */
    perfilId: text('perfil_id').references(() => perfiles.id),
  },
  (t) => [check('vinculacion_unica_chk', sql`${t.id} = 1`)],
)

/**
 * Mirror of the server's vouchers (invoices and credit notes) of this sede: the server
 * requests them to ARCA and they come down in the pull. Read-only here, so no foreign keys
 * (a page may bring a voucher before its sale).
 */
export const comprobantes = sqliteTable(
  'comprobantes',
  {
    id: id(),
    sedeId: text('sede_id').notNull(),
    cajaId: text('caja_id').notNull(),
    ventaId: text('venta_id').notNull(),
    /** A credit note: the invoice it cancels. */
    asociadoId: text('asociado_id'),
    ambiente: text('ambiente').notNull(),
    cuit: text('cuit').notNull(),
    puntoVenta: integer('punto_venta').notNull(),
    tipo: integer('tipo').notNull(),
    numero: integer('numero'),
    fecha: text('fecha'),
    total: integer('total').notNull(),
    neto: integer('neto').notNull(),
    iva: integer('iva').notNull(),
    alicuotas: text('alicuotas', { mode: 'json' }).notNull(),
    estado: text('estado', { enum: ESTADOS_COMPROBANTE }).notNull(),
    cae: text('cae'),
    caeVencimiento: text('cae_vencimiento'),
    observaciones: text('observaciones'),
    autorizadoEn: text('autorizado_en'),
    ...sincronizable,
  },
  (t) => [index('comprobantes_venta_idx').on(t.ventaId)],
)

/**
 * Local only: sales of this PC whose invoice (or credit note) couldn't be printed when it
 * happened (no connection, ARCA slow). When it gets authorized, the caja offers to print it.
 */
export const impresionesFiscales = sqliteTable(
  'impresiones_fiscales',
  {
    ventaId: text('venta_id').notNull(),
    /** 'factura' | 'nota_credito' */
    clase: text('clase', { enum: ['factura', 'nota_credito'] }).notNull(),
    createdAt: text('created_at').notNull().default(nowIso),
    /** Null while waiting; set when printed (or discarded by the cashier). */
    impresoEn: text('impreso_en'),
  },
  (t) => [
    primaryKey({ columns: [t.ventaId, t.clase] }),
    enumCheck('impresiones_fiscales_clase_chk', 'clase', ['factura', 'nota_credito']),
  ],
)

export const syncState = sqliteTable('sync_state', {
  clave: text('clave').primaryKey(),
  valor: text('valor').notNull(),
})

// ---------------------------------------------------------------------------
// Vistas
// ---------------------------------------------------------------------------

/** Stock per (producto, sede). */
export const stockActual = sqliteView('stock_actual', {
  productoId: text('producto_id').notNull(),
  sedeId: text('sede_id').notNull(),
  stock: integer('stock').notNull(),
}).as(
  sql`select producto_id, sede_id, sum(cantidad) as stock from movimientos_stock group by producto_id, sede_id`,
)
