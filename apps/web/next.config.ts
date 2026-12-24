import type { NextConfig } from 'next'

const produccion = process.env.NODE_ENV === 'production'

/**
 * Security headers for every response (panel and API). The CSP allows only this origin;
 * inline scripts and styles stay allowed because Next injects them (no nonces with static
 * pages). In development React needs eval, so the CSP is only sent in production.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

const ENCABEZADOS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'same-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  ...(produccion
    ? [
        { key: 'Content-Security-Policy', value: CSP },
        // Behind nginx + certbot: the site is only served over HTTPS.
        { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
      ]
    : []),
]

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // Workspace package ships raw TypeScript.
  transpilePackages: ['@kiosco/shared'],
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
  headers: async () => [{ source: '/:path*', headers: ENCABEZADOS }],
}

export default nextConfig
