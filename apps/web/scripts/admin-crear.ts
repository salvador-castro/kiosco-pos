/**
 * Creates a comercio and its first admin (there is no public sign-up).
 *
 *   pnpm admin:crear
 *
 * Asks for the razón social, name, email, password and the PIN for the cajas. The admin
 * enrolls the authenticator app (TOTP) on the first panel login.
 */
import { validarFormatoPin } from '@kiosco/shared'
import { eq } from 'drizzle-orm'
import { createInterface } from 'node:readline/promises'
import { z } from 'zod'
import { hashPassword, hashPin, validarPassword } from '../lib/server/credenciales'
import { comercios, credenciales, perfiles } from '../lib/server/db/schema'
import { conectar } from './lib/db'

// Not a TTY (piped answers): read whole lines. TTY: raw mode, so passwords and PIN can be
// read without echo.
const lineas = process.stdin.isTTY
  ? null
  : createInterface({ input: process.stdin })[Symbol.asyncIterator]()

function leer(oculto: boolean): Promise<string> {
  if (lineas) {
    return lineas.next().then((r) => {
      if (r.done) throw new Error('Faltan respuestas')
      return r.value as string
    })
  }
  const stdin = process.stdin
  return new Promise((resolve) => {
    let valor = ''
    const alTeclear = (datos: string) => {
      for (const c of datos) {
        if (c === '\r' || c === '\n') {
          stdin.off('data', alTeclear)
          stdin.setRawMode(false)
          stdin.pause()
          process.stdout.write('\n')
          resolve(valor)
          return
        }
        if (c === '\u0003') {
          process.stdout.write('\n')
          process.exit(130)
        }
        if (c === '\u007f' || c === '\b') {
          if (valor && !oculto) process.stdout.write('\b \b')
          valor = valor.slice(0, -1)
        } else if (c >= ' ') {
          valor += c
          if (!oculto) process.stdout.write(c)
        }
      }
    }
    stdin.setEncoding('utf8')
    stdin.setRawMode(true)
    stdin.resume()
    stdin.on('data', alTeclear)
  })
}

async function preguntar(texto: string, validar: (v: string) => string | null, oculto = false) {
  for (;;) {
    process.stdout.write(texto)
    const v = (await leer(oculto)).trim()
    if (lineas) process.stdout.write(oculto ? '\n' : `${v}\n`)
    const error = validar(v)
    if (!error) return v
    console.log(`  ✖ ${error}`)
  }
}

const noVacio = (v: string) => (v ? null : 'No puede quedar vacío')
const email = z.email()

const { db, cliente, destino } = conectar()
try {
  console.log(`Base: ${destino}\nCrea un comercio nuevo y su administrador.\n`)
  const razonSocial = await preguntar('Razón social del comercio: ', noVacio)
  const nombre = await preguntar('Nombre del administrador: ', noVacio)
  const correo = (
    await preguntar('Email (para entrar al panel): ', (v) =>
      email.safeParse(v.toLowerCase()).success ? null : 'Email inválido',
    )
  ).toLowerCase()
  const [existente] = await db
    .select({ id: perfiles.id })
    .from(perfiles)
    .where(eq(perfiles.email, correo))
  if (existente) throw new Error(`Ya existe un usuario con el email ${correo}`)

  const password = await preguntar('Contraseña: ', validarPassword, true)
  await preguntar('Repetí la contraseña: ', (v) => (v === password ? null : 'No coincide'), true)
  const pin = await preguntar(
    'PIN para las cajas (6 a 8 dígitos): ',
    (v) => validarFormatoPin('admin', v),
    true,
  )
  await preguntar('Repetí el PIN: ', (v) => (v === pin ? null : 'No coincide'), true)

  const [passwordHash, pinHash] = await Promise.all([hashPassword(password), hashPin(pin)])
  const ids = await db.transaction(async (tx) => {
    const [c] = await tx.insert(comercios).values({ razonSocial }).returning({ id: comercios.id })
    const [p] = await tx
      .insert(perfiles)
      .values({ comercioId: c!.id, email: correo, nombre, rol: 'admin', pinHash })
      .returning({ id: perfiles.id })
    await tx.insert(credenciales).values({ perfilId: p!.id, passwordHash })
    return { comercio: c!.id, perfil: p!.id }
  })
  console.log(`\n✔ Comercio ${ids.comercio}\n✔ Admin ${correo} (${ids.perfil})`)
  console.log(
    '  Al entrar al panel por primera vez te va a pedir configurar la app de autenticación.',
  )
} catch (err) {
  console.error('\n✖', err instanceof Error ? err.message : err)
  process.exitCode = 1
} finally {
  await cliente.end()
}
