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

- **Conventional Commits con la descripción en español:** `tipo(alcance): descripción`. Tipos: `feat`, `fix`, `chore`, `docs`, `ci`, `refactor`, `test`. Alcances habituales: `desktop`, `web`, `shared`, `db`, `deploy`, `seguridad`, `spec`.
- Commits chicos, uno por bloque funcional. Se trabaja directo sobre `main` y se pushea al cerrar cada bloque.
- Antes de commitear: `pnpm format:check`, `pnpm lint`, `pnpm typecheck` y `pnpm test`. Si tocaste Rust, también `cargo test` y `cargo clippy --all-targets`.
- Nunca usar `--no-verify` ni saltear hooks.

## Reglas duras de seguridad

- **Nunca crear sesiones ni tokens de caja para usuarios reales en la base de producción** (VPS) **sin pedir permiso antes.**
  - En una base de desarrollo (local) está permitido para verificar. Después, revocá o borrá la sesión (`sesiones.revocada_en`) y el token local.
  - Antes de cualquier acción de este tipo, confirmá a qué base apunta `DATABASE_URL` (mostrá solo `usuario@host/base`).
- **No te conectes al VPS por SSH.** El usuario corre los comandos y pega la salida.
- **Secretos:**
  - Nunca imprimas valores de `.env*`, de contraseñas ni de tokens. Para inspeccionarlos, mostrá solo el nombre, el largo o el prefijo.
  - Solo se commitea `.env.example`.
- **`DATABASE_URL` y `ENCRYPTION_KEY` viven solo en el servidor** (`apps/web/.env.local` en el VPS). Nunca con prefijo `VITE_` o `NEXT_PUBLIC_`, ni en la app desktop. Las cajas nunca se conectan a Postgres: todo pasa por la API.
- **API (`apps/web`):** todo route handler se arma con `apiRoute()` (`lib/server/api.ts`).
  - `comercio_id` y `rol` salen **solo** de la sesión (su perfil). Nunca se aceptan `comercio_id` o `comercioId` del body ni de la query.
  - No hay RLS: toda query filtra o escribe con `auth.comercioId`.
  - Contraseñas con argon2id; sesiones y tokens de caja se guardan solo como SHA-256 (`lib/server/tokens.ts`).
- **Antes de borrar o sobrescribir datos del usuario** (bases locales o del VPS, archivos), mirá qué hay y hacé una copia si no es trivialmente recuperable.

## Base del servidor (Postgres en el VPS)

- **Esquema:** `apps/web/lib/server/db/schema.ts` (Drizzle) es la fuente de verdad. Migraciones con `pnpm db:generate --name <nombre>` en `apps/web/db/migrations/`; triggers en migraciones custom (`--custom`).
- **Migraciones:** se aplican **solo** con `pnpm db:migrate` (en el VPS lo hace `deploy/deploy.sh`). No se corre SQL de esquema a mano.
  - **Una migración aplicada no se edita.** Para cambios, migración nueva.
  - Cada tabla sincronizable nueva lleva su trigger `<tabla>_tocar` (`tocar_fila`); las de auditoría, `bloquear_update`.
  - `apps/web/db/migrations.test.ts` (PGlite) tiene que cubrir los checks y triggers nuevos.
- Los enums de Postgres salen de `packages/shared` (`dominio.ts`, `pin.ts`, `roles.ts`): un valor nuevo ahí aparece en la próxima migración generada.
- **Despliegue y backups:** ver README, "Despliegue en el VPS". Backups diarios a Google Drive con rclone (`deploy/backup-db.sh`), sin copia en el VPS.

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

- **Next 16 con Cache Components:** no se permite `export const runtime` (Node es el default). Los route handlers autenticados llaman a `connection()`, y `apiRoute` vuelve a lanzar los errores de control de Next con `unstable_rethrow`.
- **Escribir archivos con backslashes:** no los generes con Python en un heredoc a través de la herramienta Bash, porque `\a` y `\b` se convierten en caracteres de control. Usá la herramienta Write o un script en un archivo.
- **Proxy de Drizzle:** una consulta `get` sin filas tiene que devolver `rows: null`. Con `[]`, Drizzle arma un objeto con todos los campos en `undefined`.
- **Self-joins en Drizzle:** usá `alias()` de `drizzle-orm/sqlite-core`, no `aliasedTable` (interno). Con `aliasedTable` el resultado del `select` queda tipado como `never`, y como `never` se asigna a cualquier tipo, el error puede pasar desapercibido.
- **`pnpm dev:desktop` en Ubuntu desde una terminal de un snap** (por ejemplo, VS Code instalado como snap): la app aborta con `GLib-GIO-ERROR … xsettings … 'antialiasing'`, porque hereda los esquemas GTK del snap. Correrla desde la Terminal de Ubuntu o con `env -u GSETTINGS_SCHEMA_DIR -u GTK_PATH -u GIO_MODULE_DIR`.
- **Servidor desde la app desktop:** las llamadas van por Rust (`src-tauri/src/servidor.rs`, reqwest + rustls), nunca con `fetch` desde el webview: los tokens no pasan por JS. URL por defecto `https://kiosco.salvacastro.com.ar`; en desarrollo, `KIOSCO_API_URL=http://localhost:3000 pnpm dev:desktop` (solo http para localhost). El token de la caja va al almacén seguro del SO (`keyring`; en Linux, Secret Service: hace falta un keyring de escritorio desbloqueado, como el de GNOME).
- **Sincronización (`apps/desktop/src/sync/`, `apps/web/lib/server/sync/`):** una tabla nueva que se sincroniza va en los dos lados: `TABLAS_PUSH`/`TABLAS_PULL` del servidor y `LOCALES`/`TABLAS_PULL` de la caja, con su columna `cambio_tx` y el trigger `marcar_cambio` si baja a las cajas. `src/sync/e2e.test.ts` prueba dos cajas contra el servidor real (PGlite).
- **Probar "Vincular esta PC"** necesita una base local vacía: mové la carpeta de datos (ver "Base local" abajo) a un respaldo y restaurala al terminar.
- **Prueba de la app real (E2E):** `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222 pnpm dev:desktop` (Windows) y Playwright con `chromium.connectOverCDP('http://127.0.0.1:9222')`. **Antes, copiá `%APPDATA%\ar.kiosco.pos` y restaurala al terminar.** Los atajos de teclado se prueban con `page.keyboard`; para cambiar datos de la prueba (por ejemplo, la hora de un turno) se puede editar la base con better-sqlite3 de `apps/desktop`.

- **Versiones de Tauri:** el crate `tauri` y los paquetes npm `@tauri-apps/api` y `@tauri-apps/cli` tienen que estar en la misma versión menor; si no, `tauri build` falla en la CI ("Found version mismatched Tauri packages"). Un `cargo add` de un plugin puede subir el crate: alineá los paquetes npm en el mismo commit.

## Multiplataforma

- Se desarrolla en Windows 11, macOS y Ubuntu.
- El `.exe` (NSIS) solo se buildea en Windows o en la CI (workflow `Desktop (.exe)`, que también corre `cargo test`).
- En macOS y Ubuntu, `pnpm dev:desktop` corre la app nativa. Ubuntu necesita las dependencias de sistema de Tauri (`libwebkit2gtk-4.1-dev`, etc.).
- Código nativo de una plataforma va detrás de `#[cfg(...)]`, para que el crate compile y los tests corran en todos lados. Ejemplo: la impresión RAW usa el spooler en Windows (`#[cfg(windows)]`) y una cola raw de CUPS en Linux y macOS (`#[cfg(unix)]`); en otras plataformas hay un stub que devuelve error.
- Base local:
  - Windows: `%APPDATA%\ar.kiosco.pos\kiosco.db`
  - macOS: `~/Library/Application Support/ar.kiosco.pos/kiosco.db`
  - Linux: `~/.local/share/ar.kiosco.pos/kiosco.db`
