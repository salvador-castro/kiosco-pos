# Kiosco POS

Punto de venta offline-first para kioscos en Argentina: app de escritorio para Windows (Tauri 2), API y panel admin en Vercel (Next.js) y base central en Supabase. La especificación completa y las fases están en [`PROJECT_SPEC.md`](./PROJECT_SPEC.md).

```
apps/desktop      Tauri 2 + React 19 + Vite + Tailwind v4 + shadcn (caja)
apps/web          Next.js 16 (API /api/* + panel admin)
packages/shared   permisos, importes en centavos, UUID v7 (Vitest)
supabase/         migraciones SQL + seed de desarrollo
```

## Requisitos (Windows 11)

- Node 22+ y pnpm (`corepack enable` o `npm i -g pnpm`)
- Rust con toolchain MSVC: `winget install --id Rustlang.Rustup -e`, luego `rustup default stable-msvc`
- Visual Studio (o Build Tools) con **Desktop development with C++**
- WebView2 (ya viene con Windows 11)

El Supabase CLI se instala como devDependency (`pnpm exec supabase …`), así que no hace falta instalarlo global.

## Setup local

```powershell
pnpm install
copy .env.example apps\web\.env.local
copy .env.example apps\desktop\.env.local   # dejá solo las variables VITE_*
```

| Comando                                      | Qué hace                                                    |
| -------------------------------------------- | ----------------------------------------------------------- |
| `pnpm dev:desktop`                           | Abre la app de escritorio en modo desarrollo (Vite + Tauri) |
| `pnpm dev:web`                               | Levanta Next.js en http://localhost:3000 (`/api/health`)    |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` | Chequeos de todo el monorepo (Turborepo)                    |
| `pnpm format`                                | Prettier                                                    |

> La primera compilación de Rust tarda unos 5 minutos. Las siguientes son incrementales.

## Supabase

En desarrollo se usa el proyecto remoto **`maxiKiosco`** (ref `kxaygskhpuykrtysklim`) en supabase.com. Producción va a ser otro proyecto aparte.

> **Ojo:** el Supabase CLI ahora apunta al **stack local** por defecto. Por eso todos los scripts `db:*` que tocan la base pasan `--remote` (el proyecto linkeado). Un `supabase db push` sin `--remote` no toca maxiKiosco.

**Contraseña de la DB:** el login con rol temporal del CLI puede fallar (`failed to connect as temp role` / `password authentication failed`). En ese caso conectá con la contraseña de la base, la que se define al crear el proyecto (se resetea en _Project Settings → Database_). El CLI la toma de la variable de entorno `SUPABASE_DB_PASSWORD`, así que no hace falta pasarla en cada comando:

```powershell
$env:SUPABASE_DB_PASSWORD = "<contraseña de la DB>"   # solo para esta terminal; no la guardes en el repo
```

```powershell
# 1. Login y link (una vez por máquina)
pnpm exec supabase login
pnpm db:link --project-ref kxaygskhpuykrtysklim
# 2. Aplicar migraciones pendientes al proyecto remoto
pnpm db:push            # supabase db push --remote
pnpm db:push:seed       # idem + supabase/seed.sql (solo en desarrollo)
pnpm db:push --dry-run  # ver qué se aplicaría sin aplicarlo
# Nueva migración
pnpm db:new <nombre>
# Regenerar tipos TS de la base → packages/shared/src/database.types.ts
pnpm db:types
```

**Limpiar el seed antes de producción:** `pnpm db:seed:clean` muestra qué se borraría del seed (comercio demo, sede Medrano, Caja 1 y el cajero con PIN 4826) sin tocar nada. Con `pnpm db:seed:clean --confirm` lo borra en una transacción. Necesita `SUPABASE_DB_URL` en `.env.local` de la raíz (connection string de _Connect → Session pooler_). Si el comercio demo tiene otros perfiles vinculados (por ejemplo, tu admin), no lo borra y te avisa: en ese caso actualizá sus datos reales (razón social, CUIT) en vez de borrarlo.

**Primer admin:** creá el usuario en _Authentication → Users_ y vinculalo a un perfil desde el SQL editor:

```sql
insert into public.perfiles (comercio_id, user_id, nombre, rol)
values ('0193a000-0000-7000-8000-000000000001', '<uuid de auth.users>', 'Admin', 'admin');
```

### Convenciones de la base

- Todo importe se guarda en **centavos enteros**: `bigint` en Postgres, `INTEGER` en SQLite y `number` en TS. Solo se pasa a decimales al armar requests a ARCA (`toArcaImporte`).
- Los porcentajes y márgenes se guardan en **puntos básicos** (1% = 100).
- Las tablas sincronizables tienen `id` (UUID v7 generado en el cliente), `comercio_id`, `created_at`, `updated_at`, `deleted_at` y `version`. Un trigger mantiene `updated_at` y `version`.
- **Grants explícitos:** el proyecto no da permisos sobre `public` a los roles de la API por defecto. Cada migración que crea una tabla otorga lo que necesita `authenticated` (por ahora solo `SELECT`); `service_role` recibe acceso automático a las tablas nuevas (`20261118100000_grants_api.sql`).
- **RLS** está habilitado en todas las tablas. `authenticated` solo lee lo de su comercio. Las escrituras privilegiadas pasan por la API de Vercel con la secret key.

## Base local (SQLite, `apps/desktop`)

- **Esquema:** `apps/desktop/src/db/schema.ts` (Drizzle) es la fuente de verdad.
- **Migraciones:** `pnpm --filter @kiosco/desktop db:generate --name <nombre>` genera `src-tauri/migrations/NNNN_<nombre>.sql`. `build.rs` las embebe en el `.exe` y la app las aplica **al iniciar**, antes de mostrar la UI:
  - Si la base ya existe y hay migraciones pendientes, primero guarda una copia en `%APPDATA%\ar.kiosco.pos\backups\` (se conservan las últimas 5).
  - Cada migración corre en su propia transacción, con verificación de claves foráneas. La versión aplicada queda en `PRAGMA user_version`.
  - Si una migración falla, se deshace, la app arranca igual y muestra el error.
  - Si la base es de una versión más nueva que la app, no la toca.
- **Nunca edites una migración ya publicada:** agregá una nueva.
- **Acceso:** Rust (`rusqlite`) mantiene **una sola conexión** (WAL, `foreign_keys=ON`). El frontend usa Drizzle con `sqlite-proxy` sobre dos comandos: `db_query` y `db_batch`. Todo lo que tenga que ser atómico (una venta, un cierre de caja) va en **`db.batch([...])`**, que corre en una única transacción. `db.transaction()` está deshabilitado.
- **Base:** `%APPDATA%\ar.kiosco.pos\kiosco.db`.
- **Tests:** `cargo test` (capa Rust y migraciones) y Vitest con better-sqlite3 sobre las mismas migraciones (`src/db/testing.ts`).

## API (`apps/web`)

La API usa la **secret key** (`SUPABASE_SECRET_KEY`, `sb_secret_…`), que corre como `service_role` y **saltea RLS**, así que cada endpoint se arma con `apiRoute()` (`apps/web/lib/server/api.ts`):

```ts
export const POST = apiRoute(
  { permiso: 'catalogo.abm', body: productoSchema },
  async ({ auth, body }) => {
    // auth.comercioId y auth.rol salen de `perfiles`, nunca del request
    await supabaseAdmin()
      .from('productos')
      .insert({ ...body, comercio_id: auth.comercioId })
    return Response.json({ ok: true })
  },
)
```

- `requireAuth`: exige `Authorization: Bearer <JWT de Supabase>`, verifica la firma con `getClaims` (JWKS), exige `role = authenticated` y un perfil activo de un comercio no borrado. Responde 401 o 403.
- `requirePermiso`: aplica la matriz de `@kiosco/shared` (`can`). Responde 403.
- Cualquier `comercio_id` o `comercioId` en el body (en cualquier nivel) o en la query se rechaza con **400**.
- Los errores no controlados devuelven un 500 genérico, sin filtrar detalles.
- Toda query con `supabaseAdmin()` tiene que filtrar o escribir con `auth.comercioId`.

## Instalador `.exe`

**Local:**

```powershell
pnpm build:exe
# → apps\desktop\src-tauri\target\release\bundle\nsis\Kiosco POS_<versión>_x64-setup.exe
```

**CI:** el workflow `Desktop (.exe)` corre en `windows-latest` en cada push a `main` que toque la app desktop, o de forma manual (_Actions → Run workflow_). El instalador queda como artefacto del workflow.

### Publicar una versión

1. Subí la versión en `apps/desktop/package.json`, `apps/desktop/src-tauri/tauri.conf.json` y `apps/desktop/src-tauri/Cargo.toml`.
2. Commit y tag: `git tag v0.2.0 && git push --tags`.
3. La CI crea un **Release en borrador** con el `.exe` adjunto. Revisalo y publicalo.

> El auto-update (`tauri-plugin-updater`) y la firma de código se agregan en la Fase 4. Mientras tanto, Windows SmartScreen va a advertir que el instalador no está firmado.
