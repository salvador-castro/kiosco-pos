import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  ApiError,
  assertSinComercioId,
  createApiRoute,
  requireAuth,
  requirePermiso,
  type AuthDeps,
} from './auth'

const COMERCIO = '0193a000-0000-7000-8000-000000000001'

function deps(overrides: Partial<AuthDeps> = {}): AuthDeps {
  return {
    verifyToken: vi.fn(async (t: string) =>
      t === 'ok' ? { sub: 'user-1', role: 'authenticated' } : null,
    ),
    findPerfil: vi.fn(async () => ({
      id: 'perfil-1',
      comercio_id: COMERCIO,
      rol: 'encargado' as const,
      nombre: 'Ana',
    })),
    ...overrides,
  }
}

const req = (init: { token?: string; body?: unknown; url?: string } = {}) =>
  new Request(init.url ?? 'http://localhost/api/x', {
    method: init.body === undefined ? 'GET' : 'POST',
    headers: init.token ? { authorization: `Bearer ${init.token}` } : {},
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })

describe('requireAuth', () => {
  it('sin token → 401', async () => {
    await expect(requireAuth(req(), deps())).rejects.toMatchObject({ status: 401 })
  })

  it('token inválido → 401', async () => {
    await expect(requireAuth(req({ token: 'malo' }), deps())).rejects.toMatchObject({
      status: 401,
      code: 'token_invalido',
    })
  })

  it('token mal formado (el verificador lanza) → 401, no 500', async () => {
    const d = deps({
      verifyToken: async () => {
        throw new Error('Invalid JWT structure')
      },
    })
    await expect(requireAuth(req({ token: 'abc.def.ghi' }), d)).rejects.toMatchObject({
      status: 401,
      code: 'token_invalido',
    })
  })

  it('rechaza JWT legacy anon/service (role ≠ authenticated)', async () => {
    const d = deps({ verifyToken: async () => ({ role: 'anon' }) })
    await expect(requireAuth(req({ token: 'anon' }), d)).rejects.toMatchObject({ status: 401 })
  })

  it('usuario sin perfil activo → 403', async () => {
    const d = deps({ findPerfil: async () => null })
    await expect(requireAuth(req({ token: 'ok' }), d)).rejects.toMatchObject({
      status: 403,
      code: 'sin_perfil',
    })
  })

  it('devuelve comercio y rol desde perfiles', async () => {
    const auth = await requireAuth(req({ token: 'ok' }), deps())
    expect(auth).toEqual({
      userId: 'user-1',
      perfilId: 'perfil-1',
      comercioId: COMERCIO,
      rol: 'encargado',
      nombre: 'Ana',
    })
  })
})

describe('requirePermiso', () => {
  const base = { userId: 'u', perfilId: 'p', comercioId: COMERCIO, nombre: 'x' }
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
