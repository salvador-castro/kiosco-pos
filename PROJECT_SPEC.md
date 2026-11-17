# Prompt — Sistema POS para kiosco (Tauri + React + Supabase + Vercel)

> Pegá todo esto en el agente de VS Code (Claude Code / Copilot en modo agente).
> Tip: guardalo también como `PROJECT_SPEC.md` en la raíz del repo para que el agente lo pueda releer en cada sesión.

---

Sos un desarrollador senior full stack. Vamos a construir, por fases, un **sistema de punto de venta (POS) para kioscos en Argentina**: una app de escritorio para Windows 10/11 que se distribuye como instalador `.exe`, con un backend en Vercel y la base de datos en Supabase.

**Forma de trabajo (obligatoria):**
1. Antes de escribir código, leé esta especificación completa y devolveme un **plan de la fase actual**: archivos a crear, decisiones técnicas y dudas. Esperá mi OK.
2. Trabajá **una fase por vez**. No avances de fase sin que te lo pida.
3. Hacé commits chicos y descriptivos (en español) al terminar cada bloque funcional.
4. Si una decisión no está definida acá, proponé 2 opciones con pros y contras y preguntame.
5. Todo el código va en TypeScript estricto. La UI, los mensajes y los nombres de dominio van en español; el código técnico, en inglés cuando sea convención.

---

## 1. Stack

| Capa | Tecnología |
|---|---|
| Desktop | **Tauri 2** + **React 19** + **Vite** + **TypeScript** |
| UI | **Tailwind CSS v4** + **shadcn/ui** + lucide-react. Diseño moderno, modo claro/oscuro, optimizado para teclado y lector de código de barras |
| Estado / datos | TanStack Query + Zustand (estado de caja) + React Hook Form + Zod |
| Base local (offline) | **SQLite** con capa propia en Rust (**rusqlite**, una sola conexión, transacciones reales vía `db_batch`) + **Drizzle ORM** (driver `sqlite-proxy`) en el frontend. Se descartó `tauri-plugin-sql` porque su pool de conexiones no permite transacciones que abarquen varias llamadas desde JS |
| Base central | **Supabase** (PostgreSQL + Auth + RLS + Vault) |
| Backend | **Next.js 16 (App Router, React 19) en Vercel**: route handlers para ARCA, sync y operaciones con privilegios. Además, un panel web de administración |
| Compartido | Paquete `shared`: tipos, esquemas Zod, cálculo de precios e IVA |
| Monorepo | **pnpm workspaces** + Turborepo. Una sola versión de React (19) y Tailwind (v4) en todo el monorepo |
| Instalador | `tauri build` → NSIS `.exe` + `tauri-plugin-updater` para auto-update |
| CI | GitHub Actions con `tauri-apps/tauri-action` sobre `windows-latest` para generar el `.exe` de release. Desarrollo en **Windows 11**, así que el `.exe` también se puede buildear localmente |

## 2. Estructura del repo

```
kiosco-diego/            # carpeta; el monorepo/paquete raíz se llama kiosco-pos
├─ apps/
│  ├─ desktop/          # Tauri 2 + React (caja + admin local)
│  │  ├─ src/           # React
│  │  └─ src-tauri/     # Rust: comandos nativos (impresora ESC/POS, etc.)
│  └─ web/              # Next.js en Vercel: /api/* + panel admin web
├─ packages/
│  └─ shared/           # tipos, zod, lógica de precios/IVA, constantes
├─ supabase/
│  ├─ migrations/       # SQL versionado
│  └─ seed.sql
├─ .github/workflows/   # build .exe en Windows + release
└─ PROJECT_SPEC.md
```

## 3. Arquitectura y reglas clave

- **Offline-first:** la caja **siempre** vende contra su SQLite local. Si no hay internet, el kiosco sigue funcionando.
- **Sincronización:**
  - **Pull** (Supabase → local): productos, precios, categorías, usuarios/roles, configuración. Incremental por `updated_at > last_pulled_at`.
  - **Push** (local → Supabase): ventas, ítems, pagos, movimientos de stock, sesiones de caja. Usar una tabla local `outbox` y reintentos con backoff.
  - Los IDs son **UUID v7 generados en el cliente**, para que no haya colisiones entre terminales.
  - Los movimientos de stock son **append-only**: el stock es la suma de los movimientos, así que no hay conflictos al mergear. El servidor es la fuente de verdad para precios y catálogo.
  - Borrado lógico (`deleted_at`) en todo lo que se sincroniza.
- **Multi-tenant desde el inicio:** todas las tablas llevan `comercio_id`, con **RLS** en Supabase filtrando por el comercio del usuario autenticado.
- **Seguridad:**
  - La app desktop usa **solo** la `publishable key` (`sb_publishable_…`) + el JWT del usuario. La `secret key` (`sb_secret_…`, rol `service_role`) vive **únicamente** en Vercel. No se usan las keys legacy `anon`/`service_role` (deprecadas en 2027).
  - Los certificados ARCA nunca tocan la app desktop.
  - Toda operación sensible (facturar, cambios masivos de precio, gestión de usuarios) pasa por la API de Vercel, que valida el rol.
- **Login:**
  - Admin y Encargado: Supabase Auth (email + contraseña). Requiere conexión.
  - Cajero: **PIN de 4–6 dígitos**, validado localmente contra un hash (bcrypt/argon2) sincronizado. Funciona offline.
  - **PIN mínimo de 6 dígitos para Admin y Encargado** (6–8); 4–6 para Cajero.
  - **Fase 1 (sin red):** todos los roles entran con PIN local; un asistente de primer arranque crea comercio, terminal y admin. Supabase Auth para Admin/Encargado llega en la Fase 2.
  - **Bloqueo:** 5 PIN fallidos consecutivos **por terminal** → bloqueo de 5 min, duplicándose en bloqueos consecutivos (tope 60 min). Cada intento queda en `eventos_seguridad`.

## 4. Roles y permisos

| Permiso | Admin | Encargado | Cajero |
|---|:-:|:-:|:-:|
| Vender / cobrar | ✅ | ✅ | ✅ |
| Anular venta / nota de crédito | ✅ | ✅ | ❌ (requiere autorización con PIN de encargado) |
| Modificar precio en caja | ✅ | ✅ | ❌ |
| ABM productos / categorías / proveedores | ✅ | ✅ | ❌ |
| Carga y ajuste de stock | ✅ | ✅ | ❌ |
| Actualización masiva de precios + sync | ✅ | ❌ | ❌ |
| Usuarios y roles | ✅ | ❌ | ❌ |
| Configuración fiscal ARCA | ✅ | ❌ | ❌ |
| Reportes | ✅ | ✅ (sin márgenes ni costos) | ❌ (solo su cierre de caja) |
| Apertura y cierre de caja | ✅ | ✅ | ✅ |

**Reglas de caja:**
- `F8` (quitar ítem antes de cobrar): libre para el cajero.
- `F6` (descuento): requiere PIN de Encargado/Admin, salvo hasta un **tope configurable** (default 0%).
- `F9` (modificar precio): requiere PIN de Encargado/Admin.
- **Auditoría obligatoria** en `eventos_seguridad` de cada ítem quitado, venta cancelada, cambio de precio y descuento, con usuario, producto, cantidad, monto y **quién autorizó**. Reporte de "ítems quitados y ventas canceladas por cajero" desde la Fase 1.

Implementar los permisos como **constantes en `shared`** (`can(user, 'venta.anular')`) y reforzarlos con RLS y en la API.

## 5. Modelo de datos (Supabase — adaptar el espejo en SQLite)

Todas las tablas sincronizables llevan: `id uuid pk`, `comercio_id`, `created_at`, `updated_at`, `deleted_at`, `version int`.

**Cantidades en milésimas enteras** (1 unidad = 1000; 1 kg = 1000 g) en todas las capas. `subtotal = round(cantidad × precio_unitario / 1000)` en centavos. Para productos por kg, la caja acepta decimales al ingresar el peso.

**Importes en centavos enteros en todas las capas:** `bigint` en Postgres, `INTEGER` en SQLite y `number` (entero) en TS. La conversión a decimales se hace **solo** al armar los requests a ARCA.

- `comercios`: razón social, CUIT, condición IVA (monotributo / RI), domicilio, inicio de actividades, punto de venta ARCA, ambiente (`homologacion` | `produccion`).
- `terminales`: cajas físicas del comercio (nombre, último sync, versión de la app).
- `perfiles`: `user_id` (auth.users, nullable para cajeros solo-PIN), nombre, rol, `pin_hash`, activo.
- `categorias`, `proveedores`.
- `productos`: código de barras (único por comercio, admite varios códigos vía tabla `producto_codigos`), nombre, categoría, proveedor, **`unidad_venta` (`unidad` | `kg`)**, `costo`, `margen_bps`, `precio_venta`, `alicuota_iva_bps`, `stock_minimo`, `controla_stock`, `activo`.
- `historial_precios`: producto, precio anterior, precio nuevo, usuario, motivo, `lote_id` (para actualizaciones masivas).
- `movimientos_stock`: producto, tipo (`compra` | `venta` | `ajuste` | `anulacion` | `merma`), cantidad (±), costo unitario, motivo, referencia (venta_id / compra_id), usuario, terminal.
- `compras` + `compra_items`: ingreso de mercadería por remito o factura de proveedor.
- `sesiones_caja`: terminal, usuario, apertura (monto inicial), cierre (montos declarados vs. calculados por medio de pago), diferencia, estado.
- `movimientos_caja`: retiros e ingresos de efectivo.
- `ventas`: terminal, sesión de caja, usuario, fecha, subtotal, descuento, total, estado (`completada` | `anulada`), **datos fiscales**: tipo de comprobante (C/B/A, NC), punto de venta, número, CAE, vencimiento del CAE, `estado_fiscal` (`pendiente` | `autorizado` | `rechazado` | `no_fiscal`), observaciones de ARCA, `intentos`.
- `venta_items`: producto, descripción snapshot, cantidad, precio unitario snapshot, alícuota IVA, subtotal.
- `venta_pagos`: medio (`efectivo` | `debito` | `credito` | `qr_mp` | `transferencia`), monto, vuelto.
- `arca_credenciales`: comercio, certificado y clave privada **cifrados** (Supabase Vault o AES con una key en una env var de Vercel), vencimiento.
- `arca_tokens`: caché del TA de WSAA (token, sign, expiración) por comercio y servicio.

Generá las migraciones SQL con **RLS habilitado en todas las tablas**, índices (código de barras, `updated_at`, `comercio_id`) y una vista o función `stock_actual(producto_id)`.

## 6. Módulos funcionales

### 6.1 Caja (pantalla principal — prioridad máxima en UX)
- El foco siempre está en el input de búsqueda/escaneo. El lector USB actúa como teclado: Enter agrega el ítem.
- Búsqueda por nombre con autocompletado, desde la base local (tiene que ser instantánea).
- Atajos de teclado: `F2` cobrar, `F4` cantidad, `F6` descuento, `F8` anular ítem, `Esc` cancelar, `+`/`-` cantidad.
- Cobro con uno o varios medios de pago, cálculo de vuelto, y elección de comprobante (consumidor final por defecto, con opción de CUIT/DNI del cliente).
- Al confirmar: se guarda localmente, se descuenta stock, se encola en `outbox`, se intenta facturar en ARCA y se imprime el ticket.
- Indicador visible de estado: online/offline, ventas pendientes de sincronizar y pendientes de CAE.

### 6.2 Productos y precios
- ABM con validación Zod, importación y exportación CSV/Excel.
- Precio = costo × (1 + margen). Se puede editar cualquiera de los dos y se recalcula el otro, con redondeo configurable (a $10, $50, $100).
- **Actualización masiva** (solo Admin): filtrar por categoría o proveedor → aplicar un % o un monto → **previsualizar** antes/después → confirmar. Se guarda en `historial_precios` con un `lote_id`, y las terminales lo reciben en el próximo pull. Hay que poder forzar un "sincronizar ahora" a todas las cajas (Supabase Realtime para notificar).

### 6.3 Stock
- Ingreso de compras, ajustes con motivo obligatorio y registro de mermas.
- Alertas de stock mínimo y listado de faltantes para hacer el pedido.
- **Stock negativo configurable en Ajustes:** `permitir` | `avisar` (default) | `bloquear`.
- Historial de movimientos por producto.

### 6.4 Caja / turnos
- Apertura con monto inicial, retiros, cierre con arqueo por medio de pago y diferencia, y reporte imprimible del cierre (Z interno).

### 6.5 Reportes
- Ventas por día/rango, producto, categoría, cajero y medio de pago.
- Margen bruto, ranking de productos y productos sin rotación.
- Exportación a CSV/Excel.

### 6.6 Impresión
- Ticket térmico de 80 mm con ESC/POS: los bytes se arman en TypeScript (encoder propio, testeado) y un **comando Rust en Tauri** los envía. Fase 1: **impresora Windows en modo RAW**. Puerto COM y red (TCP 9100) quedan para cuando se confirme el modelo de impresora del cliente.
- Si la venta tiene CAE: imprimir los datos fiscales obligatorios y el **QR de ARCA** (JSON en base64 según la especificación de ARCA).
- Configurar impresora y ancho desde Ajustes.

## 7. Facturación electrónica ARCA (ex AFIP)

- Implementar en `apps/web` como route handlers **con runtime Node** (no Edge):
  - `POST /api/arca/facturar` `{ venta_id }`
  - `POST /api/arca/nota-credito` `{ venta_id }`
  - `GET /api/arca/estado` (salud del servicio y último comprobante)
- **WSAA:** generar el TRA, firmarlo en CMS/PKCS#7 con el certificado (usar `node-forge`), llamar a `loginCms` y **cachear el TA en `arca_tokens`** hasta que venza. No pedir un TA nuevo si hay uno vigente, porque ARCA lo rechaza.
- **WSFEv1:** `FECompUltimoAutorizado` → `FECAESolicitar` → guardar CAE y vencimiento. Usar `FEParamGet*` para tipos y alícuotas.
- **Comprobantes:**
  - Monotributo → **Factura C** (11) y NC C (13).
  - Responsable Inscripto → **Factura B** (6) a consumidor final, **A** (1) a otro RI, y sus NC.
  - Consumidor final sin identificar, salvo que el monto supere el tope vigente de ARCA (dejarlo configurable).
- **Idempotencia:** si la venta ya tiene CAE, devolverlo sin volver a facturar. Ante timeout o error, consultar con `FECompConsultar` antes de reintentar, para no saltear ni duplicar numeración.
- **Cola de pendientes:** las ventas offline quedan en `estado_fiscal = 'pendiente'` y se facturan al reconectar, en orden cronológico. Dejar preparado (pero no implementado) el régimen **CAEA** para contingencia.
- Ambiente por comercio: homologación (`wsaahomo` / `wswhomo`) o producción. **Todo el desarrollo y los tests se hacen en homologación.**
- Para el SOAP: cliente propio liviano (`fetch` + XML con `fast-xml-parser`). No depender de SDKs pagos.

## 8. API de Vercel (además de ARCA)
- `POST /api/sync/push`: recibe lotes del outbox, valida con Zod, hace upsert idempotente por UUID y devuelve los IDs aceptados y rechazados.
- `GET /api/sync/pull?since=`: cambios desde un timestamp (o pull directo con supabase-js + RLS; elegir y justificar).
- `POST /api/precios/actualizacion-masiva` (Admin).
- `POST /api/usuarios` (Admin): alta de usuarios con la `secret key`.
- Todas validan el JWT de Supabase y el rol.

## 9. Panel web admin (`apps/web`)
- Login con Supabase Auth, solo para Admin y Encargado.
- Dashboard de ventas del día y las terminales conectadas (último sync).
- ABM de productos, actualización masiva de precios, usuarios y configuración ARCA (subida del certificado .crt y la .key).

## 10. Calidad
- ESLint + Prettier y `tsc --noEmit` en CI.
- **Vitest** para `shared` (precios, IVA, redondeos, permisos), sync y la construcción de requests de ARCA (con mocks de los XML de respuesta).
- Playwright opcional para el flujo de caja.
- Variables de entorno documentadas en `.env.example` (`.env` y `.env.local` nunca se commitean) (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `ARCA_ENCRYPTION_KEY`, etc.).
- README con: setup local, cómo vincular el proyecto Supabase remoto de desarrollo (`maxiKiosco`) y aplicar migraciones con `supabase db push --remote` (producción será otro proyecto aparte), cómo buildear el `.exe` y cómo publicar una actualización.

## 11. Fases

1. **Fase 0 – Setup:** monorepo pnpm, Tauri 2 + React + Tailwind + shadcn, Next.js, paquete `shared`, proyecto Supabase con migraciones base y CI que buildea el `.exe` en `windows-latest`.
2. **Fase 1 – MVP local (sin red):** SQLite local, login por PIN, roles, ABM de productos, pantalla de caja completa, stock, apertura/cierre de caja y ticket no fiscal.
3. **Fase 2 – Supabase + sync:** Auth, RLS, outbox push/pull, actualización masiva de precios desde Admin con notificación por Realtime y panel web admin.
4. **Fase 3 – ARCA:** WSAA + WSFEv1 en homologación, cola de pendientes, notas de crédito, QR fiscal en el ticket y configuración de certificados.
5. **Fase 4 – Extras:** reportes avanzados, Mercado Pago QR, import/export, auto-update y hardening.

**Empezá por la Fase 0: devolveme el plan y esperá mi confirmación.**