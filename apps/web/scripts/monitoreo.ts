/**
 * Health check for cron (every 15–30 min on the VPS):
 *
 *   pnpm monitoreo
 *
 * Looks for problems (rejected invoices, invoices stuck unauthorized) and emails them to
 * ALERTA_EMAIL_DESTINO. To avoid repeating the same alert every run, it keeps a small state
 * file (MONITOREO_ESTADO, default .monitoreo-estado.json): it re-sends only when the set of
 * problems changes or REENVIO_HORAS have passed. Needs ALERTA_SMTP_URL and ALERTA_EMAIL_DESTINO
 * (apps/web/.env.local on the VPS); without them it prints the problems and exits non-zero.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { configEmailDeEnv, enviarAlerta } from '../lib/server/monitoreo/email'
import { revisarSalud } from '../lib/server/monitoreo/salud'
import { conectar } from './lib/db'

const REENVIO_HORAS = 6
const ESTADO = process.env.MONITOREO_ESTADO || '.monitoreo-estado.json'

function estadoPrevio(): { firma: string; enviadoEn: number } | null {
  try {
    return existsSync(ESTADO) ? JSON.parse(readFileSync(ESTADO, 'utf8')) : null
  } catch {
    return null
  }
}

const { db, cliente, destino } = conectar()
try {
  const ahora = new Date()
  const problemas = await revisarSalud(db, { ahora })

  if (problemas.length === 0) {
    if (existsSync(ESTADO)) writeFileSync(ESTADO, JSON.stringify({ firma: '', enviadoEn: 0 }))
    console.log('✔ Todo en orden')
    process.exit(0)
  }

  const firma = problemas.map((p) => p.resumen).join(' | ')
  const asunto = `[Albert] ${firma}`
  const cuerpo = `${problemas
    .map((p) => `• ${p.resumen}\n${p.detalle.map((d) => `    ${d}`).join('\n')}`)
    .join('\n\n')}\n\nServidor: ${destino}\n${ahora.toISOString()}`

  const previo = estadoPrevio()
  const yaAvisado =
    previo?.firma === firma && ahora.getTime() - previo.enviadoEn < REENVIO_HORAS * 3_600_000
  if (yaAvisado) {
    console.log('• Problemas sin cambios, ya avisados; no se reenvía todavía')
    console.log(cuerpo)
    process.exit(0)
  }

  const cfg = configEmailDeEnv()
  if (!cfg) {
    console.error(
      '✖ Hay problemas pero falta configurar el mail (ALERTA_SMTP_URL / ALERTA_EMAIL_DESTINO):\n',
    )
    console.error(cuerpo)
    process.exitCode = 1
  } else {
    await enviarAlerta(cfg, asunto, cuerpo)
    writeFileSync(ESTADO, JSON.stringify({ firma, enviadoEn: ahora.getTime() }))
    console.log(`✉ Alerta enviada a ${cfg.destino}`)
  }
} catch (err) {
  console.error('✖ Falló el chequeo:', err instanceof Error ? err.message : err)
  process.exitCode = 1
} finally {
  await cliente.end()
}
