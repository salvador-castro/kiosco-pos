import {
  CONDICIONES_IVA,
  ESTADO_PIN_INICIAL,
  newId,
  normalizarCuit,
  validarCuit,
  validarFormatoPin,
} from '@kiosco/shared'
import { isNull } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../proxy'
import { comercio, config, perfiles, pinEstado, terminal } from '../schema'
import { CONFIG_DEFAULTS, valorConfigSql } from './config'
import { insertOutbox, iso, type PinService } from './comun'

const texto = (max: number, msg: string) => z.string().trim().min(1, msg).max(max)

/** First-run wizard data. Shared by the form (React Hook Form) and the repository. */
export const datosSetupSchema = z
  .object({
    comercio: z.object({
      razonSocial: texto(120, 'Ingresá la razón social'),
      cuit: z
        .string()
        .transform(normalizarCuit)
        .superRefine((v, ctx) => {
          const error = validarCuit(v)
          if (error) ctx.addIssue({ code: 'custom', message: error })
        }),
      condicionIva: z.enum(CONDICIONES_IVA, 'Elegí la condición frente al IVA'),
      domicilio: z
        .string()
        .trim()
        .max(200)
        .transform((v) => v || null),
    }),
    terminal: z.object({
      nombre: texto(40, 'Ingresá un nombre para la caja'),
      numero: z.coerce
        .number<number>('Ingresá un número')
        .int('Ingresá un número entero')
        .min(1, 'Entre 1 y 99')
        .max(99, 'Entre 1 y 99'),
    }),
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

export interface TerminalLocal {
  id: string
  nombre: string
  numero: number
}

/** The terminal of this machine, or null if the first-run wizard hasn't been completed. */
export async function terminalLocal(db: Db): Promise<TerminalLocal | null> {
  const t = await db
    .select({ id: terminal.id, nombre: terminal.nombre, numero: terminal.numero })
    .from(terminal)
    .where(isNull(terminal.deletedAt))
    .get()
  return t ?? null
}

/**
 * First run: comercio + terminal + admin + PIN lockout state + default config, with their
 * outbox rows, in ONE transaction. Running it twice fails (config primary keys), so a
 * double submit can't create a second terminal.
 */
export async function crearComercioInicial(
  db: Db,
  pins: PinService,
  input: DatosSetupInput,
  now = new Date(),
) {
  const datos = datosSetupSchema.parse(input)
  if (await terminalLocal(db)) throw new Error('Esta terminal ya está configurada')

  const ts = iso(now)
  const meta = { createdAt: ts, updatedAt: ts, deletedAt: null, version: 1 }
  const c = {
    id: newId(),
    razonSocial: datos.comercio.razonSocial,
    cuit: datos.comercio.cuit,
    condicionIva: datos.comercio.condicionIva,
    domicilio: datos.comercio.domicilio,
    inicioActividades: null,
    puntoVenta: null,
    ...meta,
  } satisfies typeof comercio.$inferInsert
  const t = {
    id: newId(),
    nombre: datos.terminal.nombre,
    numero: datos.terminal.numero,
    versionApp: null,
    ultimoSync: null,
    ...meta,
  } satisfies typeof terminal.$inferInsert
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
    db.insert(terminal).values(t),
    db.insert(perfiles).values(admin),
    db.insert(pinEstado).values({ terminalId: t.id, ...ESTADO_PIN_INICIAL }),
    db.insert(config).values(filasConfig.map((f) => ({ ...f, valor: valorConfigSql(f.valor) }))),
    insertOutbox(db, 'comercios', c.id, comercio, c, now),
    insertOutbox(db, 'terminales', t.id, terminal, t, now),
    insertOutbox(db, 'perfiles', admin.id, perfiles, admin, now),
    ...filasConfig
      .filter((f) => f.ambito === 'comercio')
      .map((f) => insertOutbox(db, 'config', f.clave, config, f, now)),
  ])

  return {
    terminal: { id: t.id, nombre: t.nombre, numero: t.numero } satisfies TerminalLocal,
    admin: { id: admin.id, nombre: admin.nombre, rol: admin.rol },
  }
}
