import { pinResetSchema } from '@kiosco/shared'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  ApiError,
  assertSinComercioId,
  createApiRoute,
  errorResponse,
  requireAuth,
  requirePermiso,
  type AuthDeps,
} from './auth'
import { COOKIE_SESION, hashToken } from './tokens'

const COMERCIO = '0193a000-0000-7000-8000-000000000001'

const SESION = {
  sesionId: 'sesion-1',
  email: 'ana@demo.com',
  perfilId: 'perfil-1',
  comercioId: COMERCIO,
  rol: 'encargado' as const,
  nombre: 'Ana',
  mfa: true,
}

function deps(overrides: Partial<AuthDeps> = {}): AuthDeps {
  return {
    findSesion: vi.fn(async (h: string) => (h === hashToken('ok') ? SESION : null)),
    ...overrides,
  }
}

const req = (
  init: {
    token?: string
    cookie?: string
    body?: unknown
    url?: string
    headers?: Record<string, string>
  } = {},
) =>
  new Request(init.url ?? 'http://localhost/api/x', {
    method: init.body === undefined ? 'GET' : 'POST',
    headers: {
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      ...(init.cookie ? { cookie: `otra=1; ${COOKIE_SESION}=${init.cookie}` } : {}),
      ...init.headers,
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })

describe('requireAuth', () => {
  it('sin token → 401', async () => {
    await expect(requireAuth(req(), deps())).rejects.toMatchObject({
      status: 401,
      code: 'no_autenticado',
    })
  })

  it('sesión inexistente, vencida o revocada → 401', async () => {
    await expect(requireAuth(req({ token: 'malo' }), deps())).rejects.toMatchObject({
      status: 401,
      code: 'sesion_invalida',
    })
  })

  it('busca la sesión por el hash del token, nunca por el token', async () => {
    const d = deps()
    await requireAuth(req({ token: 'ok' }), d)
    expect(d.findSesion).toHaveBeenCalledWith(hashToken('ok'))
  })

  it('token gigante → 401 sin consultar la base', async () => {
    const d = deps()
    await expect(requireAuth(req({ token: 'x'.repeat(500) }), d)).rejects.toMatchObject({
      status: 401,
    })
    expect(d.findSesion).not.toHaveBeenCalled()
  })

  it('sesión sin MFA verificado → 401 mfa_requerida', async () => {
    const d = deps({ findSesion: async () => ({ ...SESION, mfa: false }) })
    await expect(requireAuth(req({ token: 'ok' }), d)).rejects.toMatchObject({
      status: 401,
      code: 'mfa_requerida',
    })
  })

  it('devuelve comercio y rol de la sesión', async () => {
    expect(await requireAuth(req({ token: 'ok' }), deps())).toEqual({
      perfilId: 'perfil-1',
      comercioId: COMERCIO,
      rol: 'encargado',
      nombre: 'Ana',
    })
  })

  it('acepta la cookie del panel en un GET', async () => {
    const auth = await requireAuth(req({ cookie: 'ok' }), deps())
    expect(auth.perfilId).toBe('perfil-1')
  })

  it('cookie + POST: exige Origin del mismo host (CSRF)', async () => {
    const post = (headers: Record<string, string>) =>
      requireAuth(req({ cookie: 'ok', body: {}, headers }), deps())
    await expect(post({ host: 'kiosco.ejemplo.com' })).rejects.toMatchObject({
      code: 'origen_invalido',
    })
    await expect(
      post({ host: 'kiosco.ejemplo.com', origin: 'https://malo.com' }),
    ).rejects.toMatchObject({ code: 'origen_invalido' })
    await expect(
      post({ host: 'kiosco.ejemplo.com', origin: 'https://kiosco.ejemplo.com' }),
    ).resolves.toMatchObject({ perfilId: 'perfil-1' })
  })

  it('Bearer + POST no necesita Origin (la caja no es un navegador)', async () => {
    await expect(requireAuth(req({ token: 'ok', body: {} }), deps())).resolves.toMatchObject({
      perfilId: 'perfil-1',
    })
  })
})

describe('requirePermiso', () => {
  const base = { perfilId: 'p', comercioId: COMERCIO, nombre: 'x' }
  it('encargado no puede gestionar usuarios', () => {
    expect(() => requirePermiso({ ...base, rol: 'encargado' }, 'usuarios.gestionar')).toThrow(
      ApiError,
    )
  })
  it('admin sí', () => {
    expect(() => requirePermiso({ ...base, rol: 'admin' }, 'usuarios.gestionar')).not.toThrow()
    expect(() => requirePermiso({ ...base, rol: 'duenio' }, 'usuarios.gestionar')).not.toThrow()
    expect(() => requirePermiso({ ...base, rol: 'duenio' }, 'arca.configurar')).toThrow()
  })
})

describe('assertSinComercioId', () => {
  it.each([
    { comercio_id: COMERCIO },
    { comercioId: COMERCIO },
    { items: [{ nombre: 'a' }, { COMERCIO_ID: COMERCIO }] },
    { a: { b: { comercio_id: null } } },
  ])('rechaza %j', (body) => {
    expect(() => assertSinComercioId(body)).toThrow(
      expect.objectContaining({ code: 'comercio_id_no_permitido' }),
    )
  })
  it('acepta cuerpos sin comercio_id', () => {
    expect(() => assertSinComercioId({ nombre: 'x', items: [{ comercial: 1 }] })).not.toThrow()
  })
})

describe('apiRoute', () => {
  const apiRoute = createApiRoute(() => deps())
  const schema = z.object({ nombre: z.string() })

  it('pasa auth y body validado al handler', async () => {
    const handler = vi.fn(async ({ auth, body }) => Response.json({ c: auth.comercioId, body }))
    const route = apiRoute({ permiso: 'catalogo.abm', body: schema }, handler)
    const res = await route(req({ token: 'ok', body: { nombre: 'Alfajor' } }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ c: COMERCIO, body: { nombre: 'Alfajor' } })
  })

  it('403 si falta el permiso, sin ejecutar el handler', async () => {
    const handler = vi.fn()
    const route = apiRoute({ permiso: 'precios.actualizacion_masiva' }, handler)
    const res = await route(req({ token: 'ok' }))
    expect(res.status).toBe(403)
    expect(handler).not.toHaveBeenCalled()
  })

  it('400 si el body trae comercio_id', async () => {
    const route = apiRoute({ permiso: 'catalogo.abm', body: schema }, vi.fn())
    const res = await route(req({ token: 'ok', body: { nombre: 'x', comercio_id: 'otro' } }))
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('comercio_id_no_permitido')
  })

  it('400 si la query trae comercio_id', async () => {
    const route = apiRoute({}, vi.fn())
    const res = await route(req({ token: 'ok', url: 'http://localhost/api/x?comercio_id=otro' }))
    expect(res.status).toBe(400)
  })

  it('400 con detalles si el body no valida', async () => {
    const route = apiRoute({ body: schema }, vi.fn())
    const res = await route(req({ token: 'ok', body: { nombre: 1 } }))
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validacion')
  })

  it('un .parse() que falla dentro del handler devuelve 400, no 500', async () => {
    // Igual que el reset de PIN: un schema que depende del rol se valida dentro del handler.
    const route = apiRoute({}, async () => {
      pinResetSchema('cajero').parse({ pin: '1234', pinConfirmacion: '1234' })
      return Response.json({ ok: true })
    })
    const res = await route(req({ token: 'ok' }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.code).toBe('validacion')
    expect(body.error.details[0].message).toBe('El PIN no puede ser una secuencia (1234…)')
  })

  it('500 genérico ante errores no controlados (sin filtrar detalles)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const route = apiRoute({}, () => {
      throw new Error('detalle interno')
    })
    const res = await route(req({ token: 'ok' }))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('detalle interno')
  })
})

describe('errorResponse', () => {
  it('mapea un ZodError crudo a 400 validacion con los issues', async () => {
    const err = new z.ZodError([
      { code: 'custom', message: 'El PIN no puede ser una secuencia (1234…)', path: ['pin'] },
    ])
    const res = errorResponse(err)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.code).toBe('validacion')
    expect(body.error.details[0].message).toBe('El PIN no puede ser una secuencia (1234…)')
  })

  it('un error desconocido sigue siendo 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = errorResponse(new Error('boom'))
    expect(res.status).toBe(500)
    expect((await res.json()).error.code).toBe('error_interno')
  })
})
