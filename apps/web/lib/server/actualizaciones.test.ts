import { describe, expect, it } from 'vitest'
import { esMasNueva, fuenteGithub, respuestaActualizacion } from './actualizaciones'

const URL_EXE = 'https://github.com/o/r/releases/download/v0.8.0/Kiosco.POS_0.8.0_x64-setup.exe'

/** Fake GitHub: a published release with latest.json and the installer. */
function github(llamadas: string[] = []): typeof fetch {
  return (async (url: string | URL, init?: RequestInit) => {
    const u = String(url)
    llamadas.push(u)
    const auth = new Headers(init?.headers).get('authorization')
    if (auth !== 'Bearer tk') return new Response('no', { status: 401 })
    if (u.endsWith('/releases/latest')) {
      return Response.json({
        assets: [
          {
            id: 1,
            name: 'latest.json',
            url: 'https://api.github.com/a/1',
            browser_download_url: 'x',
          },
          {
            id: 2,
            name: 'setup.exe',
            url: 'https://api.github.com/a/2',
            browser_download_url: URL_EXE,
          },
        ],
      })
    }
    if (u === 'https://api.github.com/a/1') {
      return Response.json({
        version: 'v0.8.0',
        notes: 'Novedades',
        // tauri-action writes the API asset URL on a private repo, not browser_download_url.
        platforms: { 'windows-x86_64': { signature: 'firma', url: 'https://api.github.com/a/2' } },
      })
    }
    if (u.endsWith('/releases/assets/2')) return new Response('EXE')
    return new Response('?', { status: 404 })
  }) as typeof fetch
}

describe('actualizaciones', () => {
  it('compara versiones x.y.z', () => {
    expect(esMasNueva('0.10.0', '0.9.9')).toBe(true)
    expect(esMasNueva('v1.0.0', '0.99.0')).toBe(true)
    expect(esMasNueva('0.7.0', '0.7.0')).toBe(false)
    expect(esMasNueva('0.6.9', '0.7.0')).toBe(false)
    expect(esMasNueva('raro', '0.7.0')).toBe(false)
  })

  it('ofrece la última versión publicada con la descarga por el servidor, y nada si ya la tiene', async () => {
    const llamadas: string[] = []
    const f = fuenteGithub('tk', 'o/r', github(llamadas))
    const q = { target: 'windows', arch: 'x86_64', version: '0.7.0' }
    const r = await respuestaActualizacion(f, 'https://k.ar', q)
    expect(await r.json()).toEqual({
      version: '0.8.0',
      notes: 'Novedades',
      url: 'https://k.ar/api/caja/actualizacion/descarga?asset=2',
      signature: 'firma',
    })
    expect(
      (await respuestaActualizacion(f, 'https://k.ar', { ...q, version: '0.8.0' })).status,
    ).toBe(204)
    expect(
      (await respuestaActualizacion(f, 'https://k.ar', { ...q, target: 'linux' })).status,
    ).toBe(204)
    expect(llamadas.filter((l) => l.endsWith('/releases/latest'))).toHaveLength(1) // cached
    expect(await (await f.descargar(2))?.text()).toBe('EXE')
    expect(await f.descargar(1)).toBeNull() // only installers of the latest release
  })

  it('sin token configurado no hay actualizaciones', async () => {
    const f = fuenteGithub(undefined, 'o/r', github())
    const r = await respuestaActualizacion(f, 'https://k.ar', {
      target: 'windows',
      arch: 'x86_64',
      version: '0.1.0',
    })
    expect(r.status).toBe(204)
  })
})
