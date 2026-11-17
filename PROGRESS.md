# Progreso — Kiosco POS

Estado vivo del proyecto. Se actualiza al cerrar cada fase (y cuando cambia algo relevante entre fases). La especificación está en [`PROJECT_SPEC.md`](./PROJECT_SPEC.md).

| Fase                    | Estado                                   | Cierre     |
| ----------------------- | ---------------------------------------- | ---------- |
| 0 — Setup               | ✅ Completa                              | 17/11/2026 |
| Ajustes pre-Fase 1      | ✅ Completos y verificados en maxiKiosco | 18/11/2026 |
| 1 — MVP local (sin red) | ⏳ Plan pendiente de aprobación          | —          |
| 2 — Supabase + sync     | Pendiente                                | —          |
| 3 — ARCA                | Pendiente                                | —          |
| 4 — Extras              | Pendiente                                | —          |

## Fase 0 — Setup ✅

- Monorepo `kiosco-pos` (pnpm + Turborepo, TS estricto, ESLint 9, Prettier). Repo privado `salvador-castro/kiosco-pos`.
- `apps/desktop`: Tauri 2 + React 19 + Tailwind v4 + shadcn (neutral), plugin SQLite registrado, instalador NSIS en español.
- `apps/web`: Next.js 16 (Cache Components, runtime Node por defecto) + shadcn, `GET /api/health`.
- `packages/shared`: permisos `can()`, importes en centavos, márgenes en puntos básicos, redondeos, `toArcaImporte()`, UUID v7.
- Supabase: migración del núcleo (`comercios`, `terminales`, `perfiles`) con RLS y seed de desarrollo.
- CI: lint, typecheck y tests en Ubuntu; `.exe` en `windows-latest` (artefacto, y release en borrador con tag `v*`).

## Ajustes pre-Fase 1 ✅

- **Supabase CLI:** `db:push` ahora usa `--remote` (el CLI apunta al stack local por defecto). Se agregaron `db:push:seed` y `db:seed:clean`. README documentado (proyecto **maxiKiosco**, `SUPABASE_DB_PASSWORD`).
- **Seguridad de la API:** `apps/web/lib/server/api.ts` con `apiRoute()` = `requireAuth` (JWT verificado con `getClaims` + perfil activo) + `requirePermiso` + validación Zod. `comercio_id` y `rol` salen **solo** de `perfiles`, y cualquier `comercio_id` en el body o la query se rechaza con 400. 18 tests. Endpoint de ejemplo: `GET /api/me`.
- **Bloqueo de PIN:** política pura en `shared/pin.ts`: 5 fallos consecutivos **por terminal** → bloqueo de 5 min, que se duplica en bloqueos consecutivos (tope 60 min) y es resistente a atrasar el reloj. Eventos `pin_ok`, `pin_fallido` y `pin_bloqueo`. Migración `eventos_seguridad` (append-only; solo la leen admin y encargado). La persistencia en SQLite y la UI van en la Fase 1.
- **Limpieza del seed:** `pnpm db:seed:clean` (modo prueba) y `--confirm` (en una transacción). Si el comercio demo tiene perfiles reales, no lo borra y avisa.
- `PROGRESS.md` (este archivo).
- **Keys nuevas de Supabase:** se pasó a `sb_publishable_…` / `sb_secret_…` (las legacy `anon`/`service_role` se deprecan en 2027). Variables renombradas: `SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (validada: tiene que empezar con `sb_secret_`).
- **Grants explícitos** (`20261118100000_grants_api.sql`): maxiKiosco no daba `USAGE` sobre `public` a los roles de la API (42501). `service_role` tiene acceso total, incluidas las tablas futuras; `authenticated`, solo lo que otorga cada migración; `anon`, nada.
- **Verificado contra maxiKiosco (18/11):** sesión real del admin (JWT ES256, verificado localmente con el JWKS) → `GET /api/me` 200 con su perfil, comercio y 12 permisos. Responden 401: sin token, con la publishable key, con la secret key, con la firma alterada y con un token mal formado. `?comercio_id=` → 400. Fix: un token mal formado hacía que `getClaims` lanzara una excepción y la API devolvía 500.

### Pendientes del usuario

- [x] Keys de Supabase en `apps/web/.env.local`.
- [x] Migraciones `eventos_seguridad` y `grants_api` aplicadas en maxiKiosco.
- [ ] Completar `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` en `apps/desktop/.env.local` (vacías; se necesitan recién en la Fase 2).
- [ ] Aprobar el plan de la Fase 1.

## Fase 1 — MVP local 🚧

Plan aprobado el 18/11/2026 (decisiones en `PROJECT_SPEC.md`).

| Bloque                                                              | Estado       |
| ------------------------------------------------------------------- | ------------ |
| Capa SQLite (rusqlite + Drizzle, migraciones al iniciar con backup) | ✅           |
| Login por PIN offline + asistente de primer arranque                | ⏳ siguiente |
| ABM productos / categorías / proveedores                            | Pendiente    |
| Pantalla de caja + cobro                                            | Pendiente    |
| Ticket ESC/POS (Windows RAW)                                        | Pendiente    |
| Stock (compras, ajustes, mermas, faltantes)                         | Pendiente    |
| Turnos de caja + cierre Z                                           | Pendiente    |
| Reporte "ítems quitados y ventas canceladas por cajero"             | Pendiente    |

**Capa SQLite:**

- Esquema local con 21 tablas y la vista `stock_actual`, sin `comercio_id`: lo agrega el servidor al sincronizar.
- Runner de migraciones en Rust: copia de seguridad con `VACUUM INTO`, transacción por migración, verificación de claves foráneas y control con `user_version`.
- `db_query` y `db_batch` atómico. 9 tests en Rust y 7 en Vitest.
- Probado en la app real: migró `%APPDATA%\ar.kiosco.pos\kiosco.db` de v0 a v1 al arrancar.
- `shared` suma cantidades en milésimas (`subtotalItem`, `parseCantidad`), el largo de PIN por rol (admin y encargado 6–8, cajero 4–6) y los tipos de evento de auditoría de caja.
- Migración de Supabase `eventos_auditoria_caja` (tipos nuevos y `autorizado_por`), aplicada en maxiKiosco.

## Decisiones tomadas

| Tema                   | Decisión                                                                                           |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| React / Tailwind       | React 19 + Tailwind v4 en todo el monorepo                                                         |
| Importes               | Centavos enteros en todas las capas; los decimales solo en los requests a ARCA                     |
| Porcentajes            | Puntos básicos (1% = 100)                                                                          |
| TypeScript / ESLint    | TS 6.0 y ESLint 9 (typescript-eslint y eslint-config-next aún no soportan TS 7 / ESLint 10)        |
| Escrituras en Supabase | `authenticated` solo lee (RLS). Las escrituras pasan por la API con la secret key vía `apiRoute()` |
| Supabase dev           | Proyecto remoto maxiKiosco (`kxaygskhpuykrtysklim`); producción será otro proyecto                 |
| Bloqueo de PIN         | Por terminal, 5 intentos, backoff exponencial de 5 a 60 min                                        |
