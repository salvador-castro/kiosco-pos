# CLAUDE.md — Kiosco POS

Reglas para agentes (Claude Code u otros) que trabajen en este repo. Viven acá, versionadas, para no depender de la memoria local de ninguna máquina.

**Al empezar una sesión, leé:**

1. **`PROGRESS.md`:** dónde quedamos y cuál es el próximo paso exacto.
2. **`PROJECT_SPEC.md`:** la especificación y las decisiones.

## Forma de trabajo

- Antes de escribir código de una fase nueva, presentá el **plan** (archivos, decisiones y dudas) y **esperá el OK**. Trabajá una fase por vez y no avances sin que te lo pidan.
- Si una decisión no está definida, proponé 2 opciones con pros y contras, recomendá una y preguntá.
- Al cerrar cada bloque o fase, actualizá `PROGRESS.md`: el estado, "Dónde quedamos" y el próximo paso exacto.
- Si el usuario pide parar ("punto limpio"): commiteá y pusheá todo, aunque sea WIP, y dejá en `PROGRESS.md` el próximo paso concreto.
- Respuestas concisas, sin resúmenes de relleno. Si algo no se pudo verificar, decilo.
- **Versión de la app desktop:** cada build que el usuario tenga que probar (instalar el `.exe` o abrir la app para validar un bloque) lleva una versión nueva: `pnpm version:desktop` (patch: 0.1.0 → 0.1.1) o `pnpm version:desktop X.Y.Z`. Sincroniza `package.json`, `tauri.conf.json` y `Cargo.toml`; va en el commit que cierra el bloque a probar. Decí en el resumen qué versión hay que probar.

## Commits

- **Conventional Commits con la descripción en español:** `tipo(alcance): descripción`. Tipos: `feat`, `fix`, `chore`, `docs`, `ci`, `refactor`, `test`. Alcances habituales: `desktop`, `web`, `shared`, `supabase`, `seguridad`, `spec`.
- Commits chicos, uno por bloque funcional. Se trabaja directo sobre `main` y se pushea al cerrar cada bloque.
- Antes de commitear: `pnpm format:check`, `pnpm lint`, `pnpm typecheck` y `pnpm test`. Si tocaste Rust, también `cargo test` y `cargo clippy --all-targets`.
- Nunca usar `--no-verify` ni saltear hooks.

## Reglas duras de seguridad

- **Nunca generar sesiones ni tokens de usuarios reales** (`auth.admin.generateLink` + `verifyOtp`, impersonación, etc.) **en un proyecto Supabase de producción sin pedir permiso antes.**
  - En el proyecto de desarrollo **maxiKiosco** (`kxaygskhpuykrtysklim`) está permitido para verificar, pero hay que revocar la sesión después (`auth.admin.signOut(jwt)`) y borrar el token local.
  - Antes de cualquier acción de este tipo, confirmá a qué proyecto apunta.
- **Secretos:**
  - Nunca imprimas valores de `.env*` ni de las keys. Para inspeccionarlos, mostrá solo el nombre, el largo o el prefijo (`sb_secret_…`).
  - Solo se commitea `.env.example`.
- **La `SUPABASE_SECRET_KEY` (`sb_secret_…`, rol `service_role`, saltea RLS) vive solo en el servidor** (`apps/web`, Vercel). Nunca con prefijo `VITE_` o `NEXT_PUBLIC_`, ni en la app desktop.
- **API (`apps/web`):** todo route handler se arma con `apiRoute()` (`lib/server/api.ts`).
  - `comercio_id` y `rol` salen **solo** de `perfiles` vía el JWT. Nunca se aceptan `comercio_id` o `comercioId` del body ni de la query.
  - Toda query con `supabaseAdmin()` filtra o escribe con `auth.comercioId`.
- **Antes de borrar o sobrescribir datos del usuario** (bases locales, filas en Supabase, archivos), mirá qué hay y hacé una copia si no es trivialmente recuperable.

## Supabase

- **Migraciones:** se aplican **solo** con `pnpm db:push`, que corre `supabase db push --remote` (el CLI apunta al stack local por defecto). Para ver el estado: `pnpm exec supabase migration list --remote`.
  - No se corren migraciones a mano en el SQL Editor: desincroniza el historial y las migraciones viejas no son re-ejecutables.
  - **Una migración aplicada no se edita** (la única excepción es volverla idempotente). Para cambios, migración nueva: `pnpm db:new <nombre>`.
  - Si el CLI no conecta, usar `SUPABASE_DB_PASSWORD` como variable de entorno (documentado en el README).
- **Grants explícitos:** el proyecto no da permisos sobre `public` a los roles de la API.
  - Cada tabla nueva lleva `enable row level security`, más `grant select … to authenticated` solo si corresponde y su policy filtrada por `private.current_comercio_id()`.
  - `service_role` recibe permisos automáticamente (default privileges).
- Los enums de Postgres se mantienen sincronizados con `packages/shared/src/dominio.ts` y `pin.ts`.

## Convenciones de dominio (todas las capas)

| Concepto        | Representación                                                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Dinero          | Centavos enteros: `bigint` en Postgres, `INTEGER` en SQLite y `number` en TS. Decimales **solo** en los requests a ARCA (`toArcaImporte`) |
| Cantidades      | Milésimas enteras (1 unidad = 1000; 1 kg = 1000). `subtotalItem()` en `shared`                                                            |
| Porcentajes     | Puntos básicos (1% = 100)                                                                                                                 |
| IDs             | UUID v7 generados en el cliente (`newId()`)                                                                                               |
| Fechas (SQLite) | Texto ISO-8601 UTC con milisegundos                                                                                                       |
| Idioma          | UI, mensajes y nombres de dominio en español; código técnico y comentarios en inglés                                                      |

## SQLite local (`apps/desktop`)

- El esquema vive en `src/db/schema.ts`, con Drizzle como fuente de verdad. Las migraciones se generan con `pnpm --filter @kiosco/desktop db:generate --name <nombre>` y van en `src-tauri/migrations/`. **Nunca edites una migración publicada.**
- Lo que tiene que ser atómico va en **`db.batch([...])`**: una sola transacción en Rust. `db.transaction()` está deshabilitado a propósito, porque el proxy manda `BEGIN` y `COMMIT` por separado sobre una conexión compartida.
- Cada escritura que deba sincronizarse agrega su fila a `outbox` **en el mismo batch**.
- Tests de repositorios: `createTestDb()` (`src/db/testing.ts`), con better-sqlite3 y las mismas migraciones.

## Versiones fijadas (no subir sin revisar)

- **TypeScript `~6.0`:** typescript-eslint todavía no soporta TS 7.
- **ESLint `^9`:** los plugins de `eslint-config-next` todavía no soportan ESLint 10.
- **Next.js 16** usa Cache Components. Su documentación actual está en `apps/web/node_modules/next/dist/docs/` (ver `apps/web/AGENTS.md`).

## Gotchas conocidos

- **Supabase CLI dentro de Claude Code:** la sesión exporta `BUN_INSPECT` y el CLI (binario Bun) falla con `EADDRINUSE`. Correrlo como `env -u BUN_INSPECT pnpm exec supabase …`. En una terminal normal anda sin esto.
- **Next 16 con Cache Components:** no se permite `export const runtime` (Node es el default). Los route handlers autenticados llaman a `connection()`, y `apiRoute` vuelve a lanzar los errores de control de Next con `unstable_rethrow`.
- **`supabase.auth.getClaims()` lanza una excepción** con tokens mal formados en vez de devolver un error. `requireAuth` ya lo maneja como 401.
- **Escribir archivos con backslashes:** no los generes con Python en un heredoc a través de la herramienta Bash, porque `\a` y `\b` se convierten en caracteres de control. Usá la herramienta Write o un script en un archivo.
- **Proxy de Drizzle:** una consulta `get` sin filas tiene que devolver `rows: null`. Con `[]`, Drizzle arma un objeto con todos los campos en `undefined`.
- **Self-joins en Drizzle:** usá `alias()` de `drizzle-orm/sqlite-core`, no `aliasedTable` (interno). Con `aliasedTable` el resultado del `select` queda tipado como `never`, y como `never` se asigna a cualquier tipo, el error puede pasar desapercibido.
- **`pnpm dev:desktop` en Ubuntu desde una terminal de un snap** (por ejemplo, VS Code instalado como snap): la app aborta con `GLib-GIO-ERROR … xsettings … 'antialiasing'`, porque hereda los esquemas GTK del snap. Correrla desde la Terminal de Ubuntu o con `env -u GSETTINGS_SCHEMA_DIR -u GTK_PATH -u GIO_MODULE_DIR`.
- **Prueba de la app real (E2E):** `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222 pnpm dev:desktop` (Windows) y Playwright con `chromium.connectOverCDP('http://127.0.0.1:9222')`. **Antes, copiá `%APPDATA%\ar.kiosco.pos` y restaurala al terminar.** Los atajos de teclado se prueban con `page.keyboard`; para cambiar datos de la prueba (por ejemplo, la hora de un turno) se puede editar la base con better-sqlite3 de `apps/desktop`.

## Multiplataforma

- Se desarrolla en Windows 11, macOS y Ubuntu.
- El `.exe` (NSIS) solo se buildea en Windows o en la CI (workflow `Desktop (.exe)`, que también corre `cargo test`).
- En macOS y Ubuntu, `pnpm dev:desktop` corre la app nativa. Ubuntu necesita las dependencias de sistema de Tauri (`libwebkit2gtk-4.1-dev`, etc.).
- Código nativo de una plataforma va detrás de `#[cfg(...)]`, para que el crate compile y los tests corran en todos lados. Ejemplo: la impresión RAW usa el spooler en Windows (`#[cfg(windows)]`) y una cola raw de CUPS en Linux y macOS (`#[cfg(unix)]`); en otras plataformas hay un stub que devuelve error.
- Base local:
  - Windows: `%APPDATA%\ar.kiosco.pos\kiosco.db`
  - macOS: `~/Library/Application Support/ar.kiosco.pos/kiosco.db`
  - Linux: `~/.local/share/ar.kiosco.pos/kiosco.db`
