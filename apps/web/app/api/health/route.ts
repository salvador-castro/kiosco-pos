import { APP_NAME, permisosDe } from '@kiosco/shared'
import { connection } from 'next/server'
import pkg from '../../../package.json'

// Node.js runtime is the default (Cache Components does not allow a `runtime` export).
export async function GET() {
  await connection()
  return Response.json({
    ok: true,
    app: APP_NAME,
    version: pkg.version,
    permisosAdmin: permisosDe('admin').length,
    timestamp: new Date().toISOString(),
  })
}
