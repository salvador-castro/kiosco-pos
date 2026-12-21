/**
 * Applies the pending migrations of db/migrations to DATABASE_URL.
 *
 *   pnpm db:migrate
 */
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { conectar } from './lib/db'

const { db, cliente, destino } = conectar()
console.log(`Base: ${destino}`)
try {
  await migrate(db, { migrationsFolder: 'db/migrations' })
  console.log('✔ Migraciones al día')
} catch (err) {
  console.error(
    '✖ Error, la migración que falló no se aplicó:',
    err instanceof Error ? err.message : err,
  )
  process.exitCode = 1
} finally {
  await cliente.end()
}
