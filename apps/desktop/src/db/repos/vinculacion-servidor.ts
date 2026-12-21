/**
 * "Vincular esta PC" (F2.1c): writes the server's initial download into the local database.
 *
 * Only on a PC without local data: the ids come from the server, so a database created by
 * the development wizard (its own ids) can't be merged. Nothing goes to the outbox: these
 * rows came from the server.
 */
import { CONDICIONES_IVA, ESTADO_PIN_INICIAL, ROLES } from '@kiosco/shared'
import { z } from 'zod'
import type { Db } from '../proxy'
import {
  cajas,
  comercio,
  config,
  perfiles,
  perfilSedes,
  pinEstado,
  sedes,
  vinculacion,
} from '../schema'
import { CONFIG_DEFAULTS, valorConfigSql } from './config'
import { iso } from './comun'
import type { CajaLocal } from './comercio'

const meta = {
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number().int(),
}
const condicionIva = z.enum(CONDICIONES_IVA).nullable()

export const respuestaVinculacionSchema = z.object({
  sedeId: z.string(),
  cajaId: z.string(),
  descarga: z.object({
    comercio: z.object({
      id: z.string(),
      razonSocial: z.string(),
      cuit: z.string().nullable(),
      condicionIva,
      domicilio: z.string().nullable(),
      inicioActividades: z.string().nullable(),
      puntoVenta: z.number().int().nullable(),
      ...meta,
    }),
    sedes: z.array(
      z.object({
        id: z.string(),
        nombre: z.string(),
        codigo: z.string(),
        domicilio: z.string().nullable(),
        activa: z.boolean(),
        razonSocial: z.string().nullable(),
        cuit: z.string().nullable(),
        condicionIva,
        inicioActividades: z.string().nullable(),
        puntoVenta: z.number().int().nullable(),
        ...meta,
      }),
    ),
    cajas: z.array(
      z.object({
        id: z.string(),
        sedeId: z.string(),
        nombre: z.string(),
        numero: z.number().int(),
        versionApp: z.string().nullable(),
        ultimoSync: z.string().nullable(),
        ...meta,
      }),
    ),
    perfiles: z.array(
      z.object({
        id: z.string(),
        nombre: z.string(),
        rol: z.enum(ROLES),
        pinHash: z.string(),
        activo: z.boolean(),
        ...meta,
      }),
    ),
    perfilSedes: z.array(
      z.object({ id: z.string(), perfilId: z.string(), sedeId: z.string(), ...meta }),
    ),
  }),
})

export type RespuestaVinculacion = z.input<typeof respuestaVinculacionSchema>

/** True when this PC has no comercio yet (fresh install): linking is allowed. */
export async function baseLocalVacia(db: Db): Promise<boolean> {
  return !(await db.select({ id: comercio.id }).from(comercio).get())
}

export async function aplicarVinculacion(
  db: Db,
  respuesta: RespuestaVinculacion,
  now = new Date(),
): Promise<CajaLocal> {
  const { sedeId, cajaId, descarga: d } = respuestaVinculacionSchema.parse(respuesta)
  const caja = d.cajas.find((c) => c.id === cajaId && c.sedeId === sedeId)
  const sede = d.sedes.find((s) => s.id === sedeId)
  if (!caja || !sede) throw new Error('La respuesta del servidor no incluye la caja vinculada')
  if (!(await baseLocalVacia(db))) {
    throw new Error(
      'Esta PC ya tiene datos locales de otro comercio. Solo se puede vincular una instalación nueva.',
    )
  }

  const ts = iso(now)
  const filasConfig = Object.entries(CONFIG_DEFAULTS).map(([clave, c]) => ({
    clave,
    ambito: c.ambito,
    valor: valorConfigSql(c.valor),
    updatedAt: ts,
  }))
  const conBorrado = <T extends object>(f: T) => ({ ...f, deletedAt: null })

  await db.batch([
    db.insert(comercio).values(conBorrado(d.comercio)),
    db.insert(sedes).values(d.sedes.map(conBorrado)),
    db.insert(cajas).values(d.cajas.map(conBorrado)),
    ...(d.perfiles.length
      ? [db.insert(perfiles).values(d.perfiles.map((p) => conBorrado({ ...p, userId: null })))]
      : []),
    ...(d.perfilSedes.length ? [db.insert(perfilSedes).values(d.perfilSedes.map(conBorrado))] : []),
    db.insert(vinculacion).values({ id: 1, cajaId, sedeId, vinculadaEn: ts, perfilId: null }),
    db.insert(pinEstado).values({ cajaId, ...ESTADO_PIN_INICIAL }),
    db.insert(config).values(filasConfig),
  ])

  return {
    id: caja.id,
    nombre: caja.nombre,
    numero: caja.numero,
    sede: { id: sede.id, nombre: sede.nombre, codigo: sede.codigo },
  }
}
