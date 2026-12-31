/**
 * Shared constants for the local development seed and the e2e tests. Side-effect free: safe
 * to import from anywhere. These values exist ONLY for a local base and are printed by the
 * seed; they are never used against production.
 */
export const DEV_CLAVE = 'albert-dev-123456'
export const DEV_PIN = '1234'
export const DEV_PIN_GESTION = '246810'

/** Fixed TOTP secret (base32) for the panel users, so the e2e suite can compute valid codes. */
export const DEV_TOTP_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'

export const DEV_ADMIN_EMAIL = 'admin@dev.local'
export const DEV_DUENIO_EMAIL = 'duenio@dev.local'
