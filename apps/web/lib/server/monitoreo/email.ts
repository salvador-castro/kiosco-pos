/**
 * Minimal SMTP sender for the health-check alerts. Config comes from the env on the VPS
 * (apps/web/.env.local), never committed:
 *   ALERTA_SMTP_URL    e.g. smtps://usuario:clave-de-aplicacion@smtp.gmail.com:465
 *   ALERTA_EMAIL_DESTINO   where the alerts go
 *   ALERTA_EMAIL_DESDE     optional "From" (defaults to the destination)
 */
import nodemailer from 'nodemailer'

export interface ConfigEmail {
  smtpUrl: string
  desde: string
  destino: string
}

/** Reads the alert email config from the env; null if it isn't set up yet. */
export function configEmailDeEnv(): ConfigEmail | null {
  const smtpUrl = process.env.ALERTA_SMTP_URL
  const destino = process.env.ALERTA_EMAIL_DESTINO
  if (!smtpUrl || !destino) return null
  return { smtpUrl, destino, desde: process.env.ALERTA_EMAIL_DESDE || destino }
}

export async function enviarAlerta(
  cfg: ConfigEmail,
  asunto: string,
  cuerpo: string,
): Promise<void> {
  const transporte = nodemailer.createTransport(cfg.smtpUrl)
  await transporte.sendMail({ from: cfg.desde, to: cfg.destino, subject: asunto, text: cuerpo })
}
