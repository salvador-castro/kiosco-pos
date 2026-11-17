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

En desarrollo se usa un proyecto remoto, **`kiosco-pos-dev`**, en supabase.com. Producción va a ser otro proyecto aparte.

```powershell
# 1. Crear el proyecto kiosco-pos-dev en https://supabase.com/dashboard
# 2. Login y link (pide la contraseña de la DB)
pnpm exec supabase login
pnpm db:link --project-ref <ref-del-proyecto>
# 3. Aplicar migraciones (y opcionalmente el seed de desarrollo)
pnpm db:push
pnpm db:push --include-seed
# Nueva migración
pnpm db:new <nombre>
# Regenerar tipos TS de la base → packages/shared/src/database.types.ts
pnpm db:types
```

**Primer admin:** creá el usuario en _Authentication → Users_ y vinculalo a un perfil desde el SQL editor:

```sql
insert into public.perfiles (comercio_id, user_id, nombre, rol)
values ('0193a000-0000-7000-8000-000000000001', '<uuid de auth.users>', 'Admin', 'admin');
```

### Convenciones de la base

- Todo importe se guarda en **centavos enteros**: `bigint` en Postgres, `INTEGER` en SQLite y `number` en TS. Solo se pasa a decimales al armar requests a ARCA (`toArcaImporte`).
- Los porcentajes y márgenes se guardan en **puntos básicos** (1% = 100).
- Las tablas sincronizables tienen `id` (UUID v7 generado en el cliente), `comercio_id`, `created_at`, `updated_at`, `deleted_at` y `version`. Un trigger mantiene `updated_at` y `version`.
- **RLS** está habilitado en todas las tablas. `authenticated` solo lee lo de su comercio. Las escrituras privilegiadas pasan por la API de Vercel con `service_role`.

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
