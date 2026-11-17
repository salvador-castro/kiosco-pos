import {
  cajaSchema,
  ESTADO_PIN_INICIAL,
  newId,
  sedeSchema,
  validarFormatoPin,
} from '@kiosco/shared'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../proxy'
import { cajas, comercio, config, perfiles, pinEstado, sedes, vinculacion } from '../schema'
import { CONFIG_DEFAULTS, valorConfigSql } from './config'
import { insertOutbox, iso, metaAlta, type PinService } from './comun'

const texto = (max: number, msg: string) => z.string().trim().min(1, msg).max(max)

/**
 * First-run wizard data. Shared by the form (React Hook Form) and the repository.
 * Fiscal data (CUIT, condición frente al IVA, punto de venta) is NOT asked here: it varies
 * per client and the admin configures it later with ARCA. The domicilio is the sede's.
 */
export const datosSetupSchema = z
  .object({
    comercio: z.object({ nombre: texto(120, 'Ingresá el nombre del comercio') }),
    sede: sedeSchema,
    caja: cajaSchema,
    admin: z.object({
      nombre: texto(60, 'Ingresá tu nombre'),
      pin: z.string().superRefine((v, ctx) => {
        const error = validarFormatoPin('admin', v)
        if (error) ctx.addIssue({ code: 'custom', message: error })
      }),
      pinConfirmacion: z.string(),
    }),
  })
  .refine((d) => d.admin.pin === d.admin.pinConfirmacion, {
    path: ['admin', 'pinConfirmacion'],
    message: 'Los PIN no coinciden',
  })

export type DatosSetupInput = z.input<typeof datosSetupSchema>
export type DatosSetup = z.output<typeof datosSetupSchema>

/** This PC's caja and its sede (from `vinculacion`). */
export interface CajaLocal {
  id: string
  nombre: string
  numero: number
  sede: { id: string; nombre: string; codigo: string }
}

/** The caja this PC is linked to, or null if the first-run wizard hasn't been completed. */
export async function cajaLocal(db: Db): Promise<CajaLocal | null> {
  const fila = await db
    .select({
      id: cajas.id,
      nombre: cajas.nombre,
      numero: cajas.numero,
      sedeId: sedes.id,
      sedeNombre: sedes.nombre,
      sedeCodigo: sedes.codigo,
    })
    .from(vinculacion)
    .innerJoin(cajas, eq(cajas.id, vinculacion.cajaId))
    .innerJoin(sedes, eq(sedes.id, cajas.sedeId))
    .where(eq(vinculacion.id, 1))
    .get()
  if (!fila) return null
  return {
    id: fila.id,
    nombre: fila.nombre,
    numero: fila.numero,
    sede: { id: fila.sedeId, nombre: fila.sedeNombre, codigo: fila.sedeCodigo },
  }
}

/**
 * First run: comercio + sede + caja + link of this PC + admin + PIN lockout state +
 * default config, with their outbox rows, in ONE transaction. Running it twice fails
 * (config and vinculacion primary keys), so a double submit can't create a second caja.
 */
export async function crearComercioInicial(
  db: Db,
  pins: PinService,
  input: DatosSetupInput,
  now = new Date(),
) {
  const datos = datosSetupSchema.parse(input)
  if (await cajaLocal(db)) throw new Error('Esta caja ya está configurada')

  const ts = iso(now)
  const meta = metaAlta(now)
  const c = {
    id: newId(),
    razonSocial: datos.comercio.nombre,
    cuit: null,
    condicionIva: null,
    domicilio: null,
    inicioActividades: null,
    puntoVenta: null,
    ...meta,
  } satisfies typeof comercio.$inferInsert
  const sede = {
    id: newId(),
    nombre: datos.sede.nombre,
    codigo: datos.sede.codigo,
    domicilio: datos.sede.domicilio,
    activa: true,
    ...meta,
  } satisfies typeof sedes.$inferInsert
  const caja = {
    id: newId(),
    sedeId: sede.id,
    nombre: datos.caja.nombre,
    numero: datos.caja.numero,
    versionApp: null,
    ultimoSync: null,
    ...meta,
  } satisfies typeof cajas.$inferInsert
  const admin = {
    id: newId(),
    userId: null,
    nombre: datos.admin.nombre,
    rol: 'admin' as const,
    pinHash: await pins.hash(datos.admin.pin),
    activo: true,
    ...meta,
  } satisfies typeof perfiles.$inferInsert

  const filasConfig = Object.entries(CONFIG_DEFAULTS).map(([clave, d]) => ({
    clave,
    ambito: d.ambito,
    valor: d.valor,
    updatedAt: ts,
  }))

  await db.batch([
    db.insert(comercio).values(c),
    db.insert(sedes).values(sede),
    db.insert(cajas).values(caja),
    db.insert(perfiles).values(admin),
    db
      .insert(vinculacion)
      .values({ id: 1, cajaId: caja.id, sedeId: sede.id, vinculadaEn: ts, perfilId: admin.id }),
    db.insert(pinEstado).values({ cajaId: caja.id, ...ESTADO_PIN_INICIAL }),
    db.insert(config).values(filasConfig.map((f) => ({ ...f, valor: valorConfigSql(f.valor) }))),
    insertOutbox(db, 'comercios', c.id, comercio, c, now),
    insertOutbox(db, 'sedes', sede.id, sedes, sede, now),
    insertOutbox(db, 'cajas', caja.id, cajas, caja, now),
    insertOutbox(db, 'perfiles', admin.id, perfiles, admin, now),
    ...filasConfig
      .filter((f) => f.ambito === 'comercio')
      .map((f) => insertOutbox(db, 'config', f.clave, config, f, now)),
  ])

  return {
    caja: {
      id: caja.id,
      nombre: caja.nombre,
      numero: caja.numero,
      sede: { id: sede.id, nombre: sede.nombre, codigo: sede.codigo },
    } satisfies CajaLocal,
    admin: { id: admin.id, nombre: admin.nombre, rol: admin.rol },
  }
}
