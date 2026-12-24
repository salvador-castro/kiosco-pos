/**
 * Desktop auto-update, served to linked cajas only. The repo is private, so the cajas can't
 * read GitHub Releases: the server reads the latest PUBLISHED release (drafts don't count:
 * publishing it is what rolls an update out) with its own token and proxies the installer.
 * The installer is signed by CI; the caja verifies the signature with the public key built
 * into the app, so this server can't push a tampered build.
 *
 * Env (server only): ACTUALIZACIONES_GITHUB_TOKEN (fine-grained, read-only "Contents" on the
 * repo) and optionally ACTUALIZACIONES_REPO (owner/name). Unset → never an update.
 */

/** `latest.json` written by tauri-action (`includeUpdaterJson`). */
interface LatestJson {
  version: string
  notes?: string
  pub_date?: string
  platforms: Record<string, { signature: string; url: string }>
}

interface Asset {
  id: number
  name: string
  url: string
  browser_download_url: string
}

interface Publicada {
  version: string
  notas: string | null
  fecha: string | null
  plataformas: Record<string, { firma: string; assetId: number }>
}

export interface FuenteActualizaciones {
  /** Latest published release, or null (none, not configured, or GitHub unreachable). */
  ultima(): Promise<Publicada | null>
  /** The installer's bytes, only for an asset of the latest release. */
  descargar(assetId: number): Promise<Response | null>
}

/** "1.2.3" > "1.2.10"? Plain x.y.z (the app's versions); anything else is never newer. */
export function esMasNueva(candidata: string, actual: string): boolean {
  const a = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(candidata.trim())
  const b = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(actual.trim())
  if (!a || !b) return false
  for (let i = 1; i <= 3; i++) {
    const d = Number(a[i]) - Number(b[i])
    if (d !== 0) return d > 0
  }
  return false
}

/** Parses a release and its latest.json into what the cajas need. */
export function leerRelease(assets: Asset[], latest: LatestJson): Publicada {
  const plataformas: Publicada['plataformas'] = {}
  for (const [clave, p] of Object.entries(latest.platforms ?? {})) {
    // On a private repo, tauri-action writes the API asset URL (api.github.com/.../assets/ID);
    // on a public one, the browser_download_url. Match either.
    const asset = assets.find((a) => a.url === p.url || a.browser_download_url === p.url)
    if (asset && p.signature) plataformas[clave] = { firma: p.signature, assetId: asset.id }
  }
  return {
    version: latest.version.replace(/^v/, ''),
    notas: latest.notes?.trim() || null,
    fecha: latest.pub_date ?? null,
    plataformas,
  }
}

const CACHE_MS = 5 * 60_000

export function fuenteGithub(
  token = process.env.ACTUALIZACIONES_GITHUB_TOKEN,
  repo = process.env.ACTUALIZACIONES_REPO || 'salvador-castro/kiosco-pos',
  pedir: typeof fetch = fetch,
): FuenteActualizaciones {
  let cache: { en: number; valor: Publicada | null; assets: Set<number> } | null = null
  const cabeceras = (accept: string) => ({
    authorization: `Bearer ${token}`,
    accept,
    'x-github-api-version': '2022-11-28',
    'user-agent': 'kiosco-pos-servidor',
  })

  async function cargar() {
    if (cache && Date.now() - cache.en < CACHE_MS) return cache
    let valor: Publicada | null = null
    let assets = new Set<number>()
    try {
      const r = await pedir(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: cabeceras('application/vnd.github+json'),
      })
      if (r.ok) {
        const release = (await r.json()) as { assets: Asset[] }
        const json = release.assets.find((a) => a.name === 'latest.json')
        if (json) {
          const l = await pedir(json.url, { headers: cabeceras('application/octet-stream') })
          if (l.ok) {
            valor = leerRelease(release.assets, (await l.json()) as LatestJson)
            assets = new Set(Object.values(valor.plataformas).map((p) => p.assetId))
          }
        }
      }
    } catch (e) {
      console.error('[actualizaciones] no se pudo leer GitHub', e)
      // Keep serving the last good answer while GitHub is down.
      if (cache) return cache
    }
    cache = { en: Date.now(), valor, assets }
    return cache
  }

  return {
    async ultima() {
      if (!token) return null
      return (await cargar()).valor
    },
    async descargar(assetId) {
      if (!token || !(await cargar()).assets.has(assetId)) return null
      // GitHub answers with a redirect to its storage; fetch follows it and drops the
      // Authorization header on the cross-origin hop.
      const r = await pedir(`https://api.github.com/repos/${repo}/releases/assets/${assetId}`, {
        headers: cabeceras('application/octet-stream'),
      })
      return r.ok ? r : null
    },
  }
}

let fuente: FuenteActualizaciones | null = null
export const actualizaciones = () => (fuente ??= fuenteGithub())

/**
 * The updater's answer: 204 when there's nothing newer for that platform, else the
 * Tauri dynamic-update JSON pointing at our download proxy.
 */
export async function respuestaActualizacion(
  f: FuenteActualizaciones,
  base: string,
  q: { target: string; arch: string; version: string },
): Promise<Response> {
  const u = await f.ultima()
  const p = u?.plataformas[`${q.target}-${q.arch}`]
  if (!u || !p || !esMasNueva(u.version, q.version)) return new Response(null, { status: 204 })
  return Response.json({
    version: u.version,
    notes: u.notas ?? '',
    pub_date: u.fecha ?? undefined,
    url: `${base}/api/caja/actualizacion/descarga?asset=${p.assetId}`,
    signature: p.firma,
  })
}
