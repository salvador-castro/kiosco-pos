# Progreso — Kiosco POS

Estado vivo del proyecto. Se actualiza al cerrar cada fase (y cuando cambia algo relevante entre fases). La especificación está en [`PROJECT_SPEC.md`](./PROJECT_SPEC.md); las reglas para agentes, en [`CLAUDE.md`](./CLAUDE.md).

| Fase                    | Estado                                   | Cierre     |
| ----------------------- | ---------------------------------------- | ---------- |
| 0 — Setup               | ✅ Completa                              | 17/11/2026 |
| Ajustes pre-Fase 1      | ✅ Completos y verificados en maxiKiosco | 18/11/2026 |
| 1 — MVP local (sin red) | 🚧 En curso: bloque 2 sin prueba manual  | —          |
| 2 — Supabase + sync     | Pendiente                                | —          |
| 3 — ARCA                | Pendiente                                | —          |
| 4 — Extras              | Pendiente                                | —          |

## ▶ Dónde quedamos (17/11/2026, Ubuntu)

**Bloque 2 de la Fase 1 implementado y con tests; falta la prueba manual en la app** (`pnpm dev:desktop`). Todo commiteado y pusheado en `main`.

**Próximo paso exacto:**

1. **Probar el bloque 2 en la app real** (no se pudo hacer desde el agente) y corregir lo que aparezca:
   - Base vacía → asistente (nombre del comercio, caja, admin con PIN de 6–8 dígitos) → login. Ya no pide CUIT ni condición frente al IVA.
   - Login con el PIN correcto; 5 PIN incorrectos → cuenta regresiva de 5 min (cambiar de usuario no la resetea).
   - `Ctrl+L` y el botón "Bloquear" vuelven al login con el último usuario preseleccionado. Autobloqueo a los 10 min sin actividad.
   - En `/caja`, "Probar autorización de encargado": acepta el PIN de admin/encargado y comparte el bloqueo con el login.
   - Verificar en la CI que el `.exe` siga buildeando (crate `bcrypt` nuevo).
2. Aplicar en maxiKiosco la migración `20261120000000_comercio_fiscal_opcional.sql` con `pnpm db:push` (pendiente de OK del usuario).
3. Marcar el bloque 2 como ✅ y presentar el plan del **bloque 3: ABM de productos, categorías y proveedores**. Va a necesitar el ABM de usuarios (alta de encargados y cajeros con PIN) o dejarlo para un bloque aparte: decidirlo en el plan.

### Bloque 2: qué quedó hecho

- **Fix (17/11):** el teclado físico del `PinPad` perdía dígitos al tipear rápido (listener con el valor de un render anterior), así que un PIN correcto daba "incorrecto". Ahora el valor vive en un ref y `onSubmit(pin)` lo recibe directo.
- **Reset de PIN en dev:** `pnpm --filter @kiosco/desktop pin:reset` lista los perfiles sin cambiar nada; con `--confirm` pide el PIN nuevo sin eco, lo valida por rol, hace backup en `backups/`, y en una transacción guarda el hash (bcryptjs, verificado por Rust), agrega la fila de outbox y desbloquea la terminal. `--perfil <id|nombre>` y `--db <ruta>` opcionales.

- **`shared`:** `validarCuit()` (prefijo + dígito verificador), `resolverIntentoPin()` / `puedeIntentarPin()` sobre las reglas de bloqueo, `formatRestante()` y `ROL_LABEL`.
- **Rust (`src-tauri/src/pin.rs`):** crate `bcrypt`, comandos `pin_hash` (costo 10) y `pin_verificar(perfil_id, pin)`, que lee el hash de `perfiles` (solo activos y no borrados) y devuelve un booleano. Test con un vector `$2a$` de crypt_blowfish, la implementación que usa pgcrypto.
- **Repositorios (`apps/desktop/src/db/repos/`):**
  - `crearComercioInicial()`: un `db.batch` con comercio, terminal, admin, `pin_estado`, `config` por defecto y outbox (payload con nombres de columna SQL). Un doble envío falla por la PK de `config`.
  - `intentarLogin()` y `autorizarEncargado()`: mismo contador por terminal, serializados (`enSerie`), con `eventos_seguridad` + outbox en el mismo batch. `detalle.motivo` = `login` | `autorizacion`.
  - `config.valor` es JSON NOT NULL: un `null` se guarda como `'null'` (`valorConfigSql`).
  - El hashing se inyecta (`PinService`); en los tests, `fakePins()`.
- **UI:** React Router (hash) con `/setup`, `/login` y `/caja` (placeholder con el diagnóstico), TanStack Query, sesión en Zustand (solo en memoria), `PinPad` con teclado físico, asistente de 3 pasos con React Hook Form + Zod (`datosSetupSchema`, compartido con el repositorio) y el diálogo `solicitarAutorizacion(motivo)` → perfil o `null`.
- **Datos fiscales fuera del asistente:** `comercio.cuit` y `condicion_iva` pasan a ser opcionales (migración local `0001_comercio_fiscal_opcional` y la de Supabase). `validarCuit()` queda en `shared` para la configuración fiscal.
- **Seed de Supabase:** el cajero demo pasó de PIN 1234 (secuencia, inválido) a **4826**, con un test en `shared` que valida los PINs del seed. En maxiKiosco la fila ya existente conserva el hash de 1234 (el seed usa `on conflict do nothing`): se corrige con `db:seed:clean --confirm` + `db:push:seed`, o recién al sincronizar en la Fase 2.

### Al retomar en otra máquina

- [ ] `pnpm install`. Para la app desktop: Rust stable. En Ubuntu, además, las dependencias de sistema de Tauri: `libwebkit2gtk-4.1-dev`, `build-essential`, `libssl-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`.
- [ ] Recrear los `.env.local` (no están en el repo): `apps/web/.env.local` (URL, publishable y secret key de maxiKiosco), `apps/desktop/.env.local` y, en la raíz, `.env.local` con `SUPABASE_DB_URL` si se va a usar `db:seed:clean`. Modelo: `.env.example`.
- [ ] `pnpm exec supabase login` y `pnpm db:link --project-ref kxaygskhpuykrtysklim`. `supabase/.temp` no se versiona.
- [ ] Verificar: `pnpm lint && pnpm typecheck && pnpm test`, y `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml`.
- El `.exe` solo se buildea en Windows o en la CI (`Desktop (.exe)`). En macOS y Ubuntu, `pnpm dev:desktop` abre la app nativa. La base local queda en `~/Library/Application Support/ar.kiosco.pos/` (macOS) o `~/.local/share/ar.kiosco.pos/` (Linux).

### Pendientes del usuario

- [ ] Completar `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` en `apps/desktop/.env.local` (hacen falta recién en la Fase 2).
- [ ] Averiguar el modelo y la conexión de la impresora del cliente (USB con driver, COM o red).

## Fase 1 — MVP local 🚧

Plan aprobado el 18/11/2026. Las decisiones están en `PROJECT_SPEC.md`.

| #   | Bloque                                                              | Estado      |
| --- | ------------------------------------------------------------------- | ----------- |
| 1   | Capa SQLite (rusqlite + Drizzle, migraciones al iniciar con backup) | ✅          |
| 2   | Login por PIN offline + asistente de primer arranque                | 🧪 a probar |
| 3   | ABM productos / categorías / proveedores                            | Pendiente   |
| 4   | Pantalla de caja + cobro (diseño aprobado en el plan)               | Pendiente   |
| 5   | Ticket ESC/POS (Windows RAW; COM y red después)                     | Pendiente   |
| 6   | Stock (compras, ajustes, mermas, faltantes)                         | Pendiente   |
| 7   | Turnos de caja + cierre Z                                           | Pendiente   |
| 8   | Reporte "ítems quitados y ventas canceladas por cajero"             | Pendiente   |

**Bloque 1, capa SQLite ✅**

- **Esquema local:** `apps/desktop/src/db/schema.ts`, con 21 tablas y la vista `stock_actual`. No lleva `comercio_id`: lo agrega el servidor al sincronizar. Migración `src-tauri/migrations/0000_inicial.sql`.
- **Runner de migraciones (Rust)** en `src-tauri/src/db/`:
  - Las migraciones se embeben en el binario con `build.rs`.
  - Copia de seguridad con `VACUUM INTO` (se conservan 5).
  - Una transacción por migración, con verificación de claves foráneas y control con `user_version`.
  - Si la base es más nueva que la app, no la toca.
- **Comandos:** `db_query`, `db_batch` (atómico) y `db_info`. Una consulta `get` sin filas devuelve `null`, y `db.transaction()` está deshabilitado.
- **Tests:** 9 en Rust (también en la CI de Windows) y 7 en Vitest con better-sqlite3.
- **Probado en la app real:** migró `%APPDATA%\ar.kiosco.pos\kiosco.db` de v0 a v1.
- **`shared`:**
  - Cantidades en milésimas (`subtotalItem`, `parseCantidad`, `formatCantidad`).
  - `validarFormatoPin`: admin y encargado 6–8 dígitos, cajero 4–6; sin dígitos repetidos ni secuencias.
  - Enums de dominio en `dominio.ts` y tipos de evento de auditoría.
- **Supabase:** migración `eventos_auditoria_caja` (tipos nuevos y `autorizado_por`), aplicada en maxiKiosco.

## Fase 0 — Setup ✅

- Monorepo `kiosco-pos` (pnpm + Turborepo, TS estricto, ESLint 9, Prettier). Repo privado `salvador-castro/kiosco-pos`.
- `apps/desktop`: Tauri 2 + React 19 + Tailwind v4 + shadcn (neutral), instalador NSIS en español.
- `apps/web`: Next.js 16 (Cache Components, runtime Node por defecto) + shadcn, `GET /api/health`.
- `packages/shared`: permisos `can()`, importes en centavos, márgenes en puntos básicos, redondeos, `toArcaImporte()`, UUID v7.
- Supabase: migración del núcleo (`comercios`, `terminales`, `perfiles`) con RLS y seed de desarrollo.
- CI: lint, typecheck y tests en Ubuntu. El `.exe` se genera en `windows-latest` (como artefacto, y como release en borrador con un tag `v*`).

## Ajustes pre-Fase 1 ✅

- **Supabase CLI:**
  - `db:push` usa `--remote`, porque el CLI apunta al stack local por defecto.
  - Scripts nuevos: `db:push:seed` y `db:seed:clean`.
  - README: proyecto **maxiKiosco** y `SUPABASE_DB_PASSWORD`.
- **Seguridad de la API:** `apps/web/lib/server/api.ts` con `apiRoute()`, que combina `requireAuth`, `requirePermiso` y la validación Zod.
  - `requireAuth`: verifica el JWT con `getClaims` y exige un perfil activo.
  - `comercio_id` y `rol` salen solo de `perfiles`; un `comercio_id` en el body o la query devuelve 400.
  - 19 tests. Endpoint de ejemplo: `GET /api/me`.
- **Bloqueo de PIN:** reglas en `shared/pin.ts`.
  - 5 fallos seguidos por terminal bloquean 5 min; cada bloqueo seguido duplica el tiempo, hasta 60 min.
  - Atrasar el reloj no desbloquea.
  - Migración `eventos_seguridad`: no se edita y solo la leen admin y encargado.
- **Limpieza del seed:** `pnpm db:seed:clean` muestra qué borraría; con `--confirm` lo borra en una sola transacción.
- **Keys nuevas de Supabase:** `sb_publishable_…` / `sb_secret_…`. Variables: `SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` y `SUPABASE_SECRET_KEY` (tiene que empezar con `sb_secret_`).
- **Grants explícitos** (`20261118100000_grants_api.sql`): maxiKiosco no daba `USAGE` sobre `public` a los roles de la API.
- **Verificado contra maxiKiosco:** con una sesión real del admin, `GET /api/me` devuelve 200.
  - Responden 401: sin token, con la publishable key, con la secret key, con la firma alterada y con un token mal formado.
  - `?comercio_id=` devuelve 400.

## Migraciones de Supabase aplicadas en maxiKiosco

| Migración                                     | Contenido                                         |
| --------------------------------------------- | ------------------------------------------------- |
| `20261117000000_nucleo.sql`                   | comercios, terminales, perfiles, helpers, RLS     |
| `20261118000000_eventos_seguridad.sql`        | eventos de seguridad append-only                  |
| `20261118100000_grants_api.sql`               | grants explícitos para service_role/authenticated |
| `20261119000000_eventos_auditoria_caja.sql`   | tipos de auditoría de caja + `autorizado_por`     |
| `20261120000000_comercio_fiscal_opcional.sql` | ⏳ sin aplicar: CUIT y condición IVA opcionales   |

## Decisiones tomadas

| Tema                   | Decisión                                                                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| React / Tailwind       | React 19 + Tailwind v4 en todo el monorepo                                                                                                                                            |
| Importes               | Centavos enteros en todas las capas; los decimales solo en los requests a ARCA                                                                                                        |
| Cantidades             | Milésimas enteras; `subtotal = round(cantidad × precio / 1000)`; productos por `unidad` o `kg`                                                                                        |
| Porcentajes            | Puntos básicos (1% = 100)                                                                                                                                                             |
| TypeScript / ESLint    | TS 6.0 y ESLint 9 (typescript-eslint y eslint-config-next aún no soportan TS 7 / ESLint 10)                                                                                           |
| SQLite local           | rusqlite propio (una conexión, `db_batch` transaccional) en lugar de tauri-plugin-sql                                                                                                 |
| Escrituras en Supabase | `authenticated` solo lee (RLS). Las escrituras pasan por la API con la secret key vía `apiRoute()`                                                                                    |
| Supabase dev           | Proyecto remoto maxiKiosco (`kxaygskhpuykrtysklim`); producción será otro proyecto                                                                                                    |
| Login Fase 1           | PIN local para todos los roles; asistente de primer arranque. Supabase Auth en Fase 2                                                                                                 |
| PIN                    | Admin/encargado 6–8 dígitos, cajero 4–6; sin repetidos ni secuencias                                                                                                                  |
| Bloqueo de PIN         | Por terminal, 5 intentos, backoff exponencial de 5 a 60 min                                                                                                                           |
| Caja                   | F8 libre antes de cobrar; F6 (sobre el tope) y F9 piden PIN de encargado; todo queda auditado                                                                                         |
| Stock negativo         | Configurable: permitir / avisar (default) / bloquear                                                                                                                                  |
| Impresora              | Windows RAW en la Fase 1; COM y red cuando se confirme el modelo                                                                                                                      |
| Datos fiscales         | El asistente no pide CUIT ni condición frente al IVA (varía según el cliente). Los configura el admin junto con ARCA en la Fase 3, que debe contemplar más condiciones (exento, etc.) |
