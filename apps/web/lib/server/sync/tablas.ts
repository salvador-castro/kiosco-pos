/**
 * What a caja may push, table by table (POST /api/sync/push), and what it pulls
 * (GET /api/sync/pull). Rows travel keyed by SQL column names, which are the same in
 * SQLite and Postgres; values in JSON types (ISO timestamps, booleans, numbers).
 *
 * Modes:
 *  - `lww` (mutable): upsert; an existing row is replaced only by a newer `updated_at`
 *    ("last change wins", decision of 21/12).
 *  - `insertar` (append-only): insert once; a repeated push is a no-op.
 * Scope, checked against the device token (never trusted from the row):
 *  - `comercio`: catalog, users, sedes, config. comercio_id comes from the token.
 *  - `caja`: operations; sede_id and caja_id must be the device's.
 *  - `venta` / `turno`: children of a sale or a shift of this caja.
 */
import {
  CONDICIONES_IVA,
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
import type { PgTable } from 'drizzle-orm/pg-core'
import { z } from 'zod'
import * as s from '../db/schema'

const uuid = z.uuid()
const uuidN = z.uuid().nullable()
const texto = (max = 500) => z.string().max(max)
const textoN = (max = 500) => z.string().max(max).nullable()
const entero = z.number().int()
const enteroN = z.number().int().nullable()
const centavos = z.number().int().safe()
const centavosN = centavos.nullable()
const fecha = z.iso.datetime({ offset: true }).transform((v) => new Date(v))
const fechaN = fecha.nullable()
/** Plain date (YYYY-MM-DD), e.g. inicio de actividades. */
const dia = z.iso.date().nullable()
const enumN = <T extends readonly [string, ...string[]]>(v: T) => z.enum(v).nullable()

const sincronizable = {
  created_at: fecha,
  updated_at: fecha,
  deleted_at: fechaN,
}

export type Modo = 'lww' | 'insertar'
export type Alcance = 'comercio' | 'caja' | 'venta' | 'turno'

export interface TablaPush {
  pg: PgTable
  modo: Modo
  alcance: Alcance
  campos: z.ZodObject
}

const fiscal = {
  razon_social: textoN(200),
  cuit: textoN(11),
  condicion_iva: enumN(CONDICIONES_IVA),
  ingresos_brutos: textoN(20),
  inicio_actividades: dia,
  punto_venta: enteroN,
}

export const TABLAS_PUSH: Record<string, TablaPush> = {
  comercios: {
    pg: s.comercios,
    modo: 'lww',
    alcance: 'comercio',
    campos: z.object({
      id: uuid,
      ...fiscal,
      razon_social: texto(200),
      domicilio: textoN(),
      ...sincronizable,
    }),
  },
  sedes: {
    pg: s.sedes,
    modo: 'lww',
    alcance: 'comercio',
    campos: z.object({
      id: uuid,
      nombre: texto(100),
      codigo: texto(4),
      domicilio: textoN(),
      activa: z.boolean(),
      ...fiscal,
      ...sincronizable,
    }),
  },
  cajas: {
    pg: s.cajas,
    modo: 'lww',
    alcance: 'comercio',
    campos: z.object({
      id: uuid,
      sede_id: uuid,
      nombre: texto(100),
      numero: entero,
      ...sincronizable,
    }),
  },
  perfiles: {
    pg: s.perfiles,
    modo: 'lww',
    alcance: 'comercio',
    campos: z.object({
      id: uuid,
      nombre: texto(100),
      rol: z.enum(ROLES),
      pin_hash: texto(100),
      activo: z.boolean(),
      ...sincronizable,
    }),
  },
  perfil_sedes: {
    pg: s.perfilSedes,
    modo: 'lww',
    alcance: 'comercio',
    campos: z.object({ id: uuid, perfil_id: uuid, sede_id: uuid, ...sincronizable }),
  },
  categorias: {
    pg: s.categorias,
    modo: 'lww',
    alcance: 'comercio',
    campos: z.object({ id: uuid, nombre: texto(100), ...sincronizable }),
  },
  proveedores: {
    pg: s.proveedores,
    modo: 'lww',
    alcance: 'comercio',
    campos: z.object({
      id: uuid,
      nombre: texto(200),
      cuit: textoN(20),
      telefono: textoN(50),
      email: textoN(200),
      notas: textoN(2000),
      ...sincronizable,
    }),
  },
  productos: {
    pg: s.productos,
    modo: 'lww',
    alcance: 'comercio',
    campos: z.object({
      id: uuid,
      nombre: texto(200),
      categoria_id: uuidN,
      proveedor_id: uuidN,
      unidad_venta: z.enum(UNIDADES_VENTA),
      costo: centavos,
      margen_bps: enteroN,
      precio_venta: centavos,
      alicuota_iva_bps: entero,
      stock_minimo: entero,
      controla_stock: z.boolean(),
      activo: z.boolean(),
      creado_por: uuidN,
      revision_pendiente: z.boolean(),
      ...sincronizable,
    }),
  },
  producto_sede: {
    pg: s.productoSede,
    modo: 'lww',
    alcance: 'comercio',
    campos: z.object({
      id: uuid,
      producto_id: uuid,
      sede_id: uuid,
      habilitado: z.boolean(),
      precio_venta: centavosN,
      stock_minimo: enteroN,
      ...sincronizable,
    }),
  },
  producto_codigos: {
    pg: s.productoCodigos,
    modo: 'lww',
    alcance: 'comercio',
    campos: z.object({ id: uuid, producto_id: uuid, codigo: texto(64), ...sincronizable }),
  },
  historial_precios: {
    pg: s.historialPrecios,
    modo: 'insertar',
    alcance: 'comercio',
    campos: z.object({
      id: uuid,
      producto_id: uuid,
      sede_id: uuidN,
      precio_anterior: centavosN,
      precio_nuevo: centavos,
      costo_anterior: centavosN,
      costo_nuevo: centavosN,
      perfil_id: uuidN,
      motivo: textoN(),
      lote_id: uuidN,
      created_at: fecha,
    }),
  },
  config: {
    pg: s.config,
    modo: 'lww',
    alcance: 'comercio',
    campos: z.object({
      clave: texto(64),
      ambito: z.literal('comercio'),
      valor: z.json(),
      updated_at: fecha,
    }),
  },
  turnos: {
    pg: s.turnos,
    modo: 'lww',
    alcance: 'caja',
    campos: z.object({
      id: uuid,
      sede_id: uuid,
      caja_id: uuid,
      numero: entero,
      perfil_id: uuid,
      abierto_en: fecha,
      monto_sugerido: centavosN,
      monto_inicial: centavos,
      diferencia_apertura: centavos,
      motivo_diferencia_apertura: textoN(),
      estado: z.enum(ESTADOS_TURNO),
      cerrado_en: fechaN,
      perfil_cierre_id: uuidN,
      cierre_forzado: z.boolean(),
      autorizado_cierre_por: uuidN,
      diferencia: centavosN,
      efectivo_dejado: centavosN,
      ...sincronizable,
    }),
  },
  arqueos_caja: {
    pg: s.arqueosCaja,
    modo: 'insertar',
    alcance: 'turno',
    campos: z.object({
      id: uuid,
      turno_id: uuid,
      medio: z.enum(MEDIOS_PAGO),
      calculado: centavos,
      declarado: centavos,
      contado: z.boolean(),
      created_at: fecha,
    }),
  },
  movimientos_caja: {
    pg: s.movimientosCaja,
    modo: 'insertar',
    alcance: 'caja',
    campos: z.object({
      id: uuid,
      sede_id: uuid,
      caja_id: uuid,
      turno_id: uuid,
      tipo: z.enum(TIPOS_MOVIMIENTO_CAJA),
      monto: centavos,
      motivo: texto(),
      perfil_id: uuid,
      autorizado_por: uuidN,
      created_at: fecha,
    }),
  },
  ventas: {
    pg: s.ventas,
    modo: 'lww',
    alcance: 'caja',
    campos: z.object({
      id: uuid,
      sede_id: uuid,
      caja_id: uuid,
      turno_id: uuid,
      perfil_id: uuid,
      numero: entero,
      fecha,
      subtotal: centavos,
      descuento: centavos,
      total: centavos,
      estado: z.enum(ESTADOS_VENTA),
      tipo_comprobante: enteroN,
      punto_venta: enteroN,
      numero_comprobante: enteroN,
      cae: textoN(20),
      cae_vencimiento: dia,
      estado_fiscal: z.enum(ESTADOS_FISCALES),
      observaciones_fiscales: textoN(2000),
      intentos_fiscales: entero,
      cliente_doc_tipo: enteroN,
      cliente_doc_nro: textoN(20),
      ...sincronizable,
    }),
  },
  venta_items: {
    pg: s.ventaItems,
    modo: 'insertar',
    alcance: 'venta',
    campos: z.object({
      id: uuid,
      venta_id: uuid,
      producto_id: uuidN,
      descripcion: texto(200),
      cantidad: entero,
      unidad_venta: z.enum(UNIDADES_VENTA),
      precio_unitario: centavos,
      precio_original: centavosN,
      alicuota_iva_bps: entero,
      descuento: centavos,
      subtotal: centavos,
      orden: entero,
      created_at: fecha,
    }),
  },
  venta_pagos: {
    pg: s.ventaPagos,
    modo: 'insertar',
    alcance: 'venta',
    campos: z.object({
      id: uuid,
      venta_id: uuid,
      medio: z.enum(MEDIOS_PAGO),
      monto: centavos,
      vuelto: centavos,
      created_at: fecha,
    }),
  },
  movimientos_stock: {
    pg: s.movimientosStock,
    modo: 'insertar',
    alcance: 'caja',
    campos: z.object({
      id: uuid,
      producto_id: uuid,
      sede_id: uuid,
      tipo: z.enum(TIPOS_MOVIMIENTO_STOCK),
      cantidad: entero,
      costo_unitario: centavosN,
      motivo: textoN(),
      venta_id: uuidN,
      // Optional: cajas before 0.7.0 don't send it.
      recepcion_id: uuidN.optional(),
      perfil_id: uuidN,
      caja_id: uuidN,
      created_at: fecha,
    }),
  },
  recepciones: {
    pg: s.recepciones,
    modo: 'insertar',
    alcance: 'caja',
    campos: z.object({
      id: uuid,
      sede_id: uuid,
      caja_id: uuid,
      envio_id: uuid,
      perfil_id: uuid,
      notas: textoN(),
      created_at: fecha,
    }),
  },
  vales: {
    pg: s.vales,
    modo: 'insertar',
    alcance: 'caja',
    campos: z.object({
      id: uuid,
      venta_id: uuid,
      numero: texto(40),
      sede_id: uuid,
      caja_id: uuid,
      perfil_id: uuid,
      monto: centavos.positive(),
      created_at: fecha,
    }),
  },
  cobros_vale: {
    pg: s.cobrosVale,
    modo: 'insertar',
    alcance: 'caja',
    campos: z.object({
      id: uuid,
      vale_id: uuid,
      sede_id: uuid,
      caja_id: uuid,
      turno_id: uuid,
      perfil_id: uuid,
      medio: z.enum(MEDIOS_PAGO).exclude(['vale']),
      monto: centavos.positive(),
      created_at: fecha,
    }),
  },
  eventos_seguridad: {
    pg: s.eventosSeguridad,
    modo: 'insertar',
    alcance: 'caja',
    campos: z.object({
      id: uuid,
      sede_id: uuid,
      caja_id: uuid,
      turno_id: uuidN,
      perfil_id: uuidN,
      autorizado_por: uuidN,
      tipo: z.enum(TIPOS_EVENTO_SEGURIDAD),
      detalle: z.record(z.string(), z.json()),
      ocurrido_en: fecha,
    }),
  },
}

/**
 * Tables a caja downloads, in dependency order (a row's references arrive before it).
 * All of them carry `cambio_tx`.
 */
export const TABLAS_PULL = [
  'comercios',
  'sedes',
  'cajas',
  'perfiles',
  'perfil_sedes',
  'categorias',
  'proveedores',
  'productos',
  'producto_sede',
  'producto_codigos',
  'historial_precios',
  'config',
  'envios',
  'envio_items',
  'recepciones',
  'movimientos_stock',
  'vales',
  'cobros_vale',
  'comprobantes',
] as const
export type TablaPull = (typeof TABLAS_PULL)[number]
