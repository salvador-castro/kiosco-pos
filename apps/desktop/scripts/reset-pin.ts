/**
 * DEV ONLY: resets a perfil's PIN in the local SQLite DB (e.g. a forgotten admin PIN).
 *
 *   pnpm --filter @kiosco/desktop pin:reset                 # lists perfiles, changes nothing
 *   pnpm --filter @kiosco/desktop pin:reset --confirm       # the only active admin
 *   pnpm --filter @kiosco/desktop pin:reset --perfil <id|nombre> --confirm
 *   ... --db <path>                                         # another DB file
 *
 * Safety:
 *  - The new PIN is read from the terminal without echo (never from argv / shell history)
 *    and validated with the same rules as the app (`validarFormatoPin` by role).
 *  - Backup with SQLite's online backup API before writing.
 *  - One transaction: new bcrypt hash (cost 10, verified by Rust), version/updated_at bump,
 *    outbox row (Fase 2 sync) and the terminal lock reset.
 *  - Never prints hashes. Close the app first (it would keep working, but it's cleaner).
 */
import { newId, validarFormatoPin, type Rol } from '@kiosco/shared'
import bcrypt from 'bcryptjs'
import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

const { values: args } = parseArgs({
  options: {
    db: { type: 'string' },
    perfil: { type: 'string' },
    confirm: { type: 'boolean', default: false },
  },
})

function defaultDbPath(): string {
  const id = 'ar.kiosco.pos'
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA ?? '', id, 'kiosco.db')
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library/Application Support', id, 'kiosco.db')
  }
  return path.join(
    process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local/share'),
    id,
    'kiosco.db',
  )
}

/** Reads a line from the TTY without echoing it. */
function leerOculto(prompt: string): Promise<string> {
  const stdin = process.stdin
  if (!stdin.isTTY) throw new Error('Se necesita una terminal interactiva para ingresar el PIN')
  process.stdout.write(prompt)
  stdin.setRawMode(true)
  stdin.resume()
  stdin.setEncoding('utf8')
  return new Promise((resolve, reject) => {
    let valor = ''
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          fin()
          process.stdout.write('\n')
          return resolve(valor)
        }
        if (c === '\u0003') {
          fin()
          process.stdout.write('\n')
          return reject(new Error('Cancelado'))
        }
        if (c === '\u007f' || c === '\b') valor = valor.slice(0, -1)
        else valor += c
      }
    }
    const fin = () => {
      stdin.off('data', onData)
      stdin.setRawMode(false)
      stdin.pause()
    }
    stdin.on('data', onData)
  })
}

interface PerfilFila {
  id: string
  nombre: string
  rol: Rol
  activo: number
  deleted_at: string | null
}

async function main() {
  const file = args.db ?? defaultDbPath()
  const db = new Database(file, { fileMustExist: true })
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')

  const perfiles = db
    .prepare('select id, nombre, rol, activo, deleted_at from perfiles order by created_at')
    .all() as PerfilFila[]
  console.log(`Base: ${file}`)
  console.table(
    perfiles.map((p) => ({ id: p.id, nombre: p.nombre, rol: p.rol, activo: !!p.activo })),
  )

  const activos = perfiles.filter((p) => p.activo && !p.deleted_at)
  const objetivo = args.perfil
    ? activos.filter(
        (p) => p.id === args.perfil || p.nombre.toLowerCase() === args.perfil?.toLowerCase(),
      )
    : activos.filter((p) => p.rol === 'admin')
  if (objetivo.length !== 1) {
    throw new Error(
      objetivo.length === 0
        ? 'No hay un perfil activo que coincida'
        : 'Hay más de un perfil posible: elegí uno con --perfil <id|nombre>',
    )
  }
  const perfil = objetivo[0] as PerfilFila
  console.log(`Perfil: ${perfil.nombre} (${perfil.rol})`)
  if (!args.confirm) {
    console.log('Sin cambios. Volvé a correrlo con --confirm para elegir el PIN nuevo.')
    return
  }

  const pin = await leerOculto('PIN nuevo: ')
  const error = validarFormatoPin(perfil.rol, pin)
  if (error) throw new Error(error)
  if ((await leerOculto('Repetilo: ')) !== pin) throw new Error('Los PIN no coinciden')

  const backups = path.join(path.dirname(file), 'backups')
  mkdirSync(backups, { recursive: true })
  const backup = path.join(backups, `kiosco-pre-reset-pin-${Date.now()}.db`)
  await db.backup(backup)
  console.log(`Copia de seguridad: ${backup}`)

  const hash = await bcrypt.hash(pin, 10)
  const ahora = new Date().toISOString()
  db.transaction(() => {
    db.prepare(
      'update perfiles set pin_hash = ?, updated_at = ?, version = version + 1 where id = ?',
    ).run(hash, ahora, perfil.id)
    const fila = db.prepare('select * from perfiles where id = ?').get(perfil.id) as Record<
      string,
      unknown
    >
    db.prepare(
      'insert into outbox (id, tabla, entidad_id, payload, created_at) values (?, ?, ?, ?, ?)',
    ).run(newId(), 'perfiles', perfil.id, JSON.stringify({ ...fila, activo: !!fila.activo }), ahora)
    // Unlock the terminal(s): a forgotten PIN usually comes with a lockout.
    db.prepare(
      'update pin_estado set fallos_consecutivos = 0, bloqueos_consecutivos = 0, bloqueado_hasta = null',
    ).run()
  })()
  db.close()
  console.log(`Listo: PIN de ${perfil.nombre} actualizado y bloqueo de la terminal reiniciado.`)
}

main().catch((e: unknown) => {
  console.error(`Error: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(1)
})
