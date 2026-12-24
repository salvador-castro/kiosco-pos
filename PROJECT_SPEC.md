# Prompt — Sistema POS para kiosco (Tauri + React + Next.js + Postgres en VPS propio)

> Pegá todo esto en el agente de VS Code (Claude Code / Copilot en modo agente).
> Tip: guardalo también como `PROJECT_SPEC.md` en la raíz del repo para que el agente lo pueda releer en cada sesión.

---

Sos un desarrollador senior full stack. Vamos a construir, por fases, un **sistema de punto de venta (POS) para kioscos en Argentina**: una app de escritorio para Windows 10/11 que se distribuye como instalador `.exe`, con un backend (Next.js) y la base de datos (Postgres) en un VPS propio.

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
| Base central | **PostgreSQL 18 en VPS propio** (Ubuntu 24.04), esquema con Drizzle. Sin Supabase desde el 21/12/2026: solo la API accede a la base |
| Backend | **Next.js 16 (App Router, React 19) en el mismo VPS** (pm2 detrás de nginx + certbot): route handlers para ARCA, sync, autenticación y operaciones con privilegios. Además, un panel web de administración |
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
│  └─ web/              # Next.js en el VPS: /api/* + panel admin web + esquema Postgres (db/migrations)
├─ packages/
│  └─ shared/           # tipos, zod, lógica de precios/IVA, constantes
├─ deploy/             # nginx, pm2, deploy.sh y backup-db.sh (rclone → Google Drive)
├─ .github/workflows/   # build .exe en Windows + release
└─ PROJECT_SPEC.md
```

## 3. Arquitectura y reglas clave

- **Offline-first:** la caja **siempre** vende contra su SQLite local. Si no hay internet, el kiosco sigue funcionando.
- **Multi-sede:** **comercio → sedes → cajas.** Ejemplo real: sede Medrano (Caja 1–2), sede Campus (Caja 1–7). El nombre y el número de caja son únicos dentro de la sede.
  - **Una PC = una caja**, fija en una sede. Al instalar, un admin o dueño **vincula** la PC a sede + caja (Fase 1: asistente local, solo desarrollo; Fase 2: vinculación contra la API, ver §3.1). Admin y dueño pueden **revincular** si la PC cambia de lugar.
  - Cada caja guarda localmente el catálogo del comercio, la configuración por sede de su sede, los usuarios de su sede (más admin y dueño) y sus propias operaciones. Con varias cajas en la misma sede, el stock compartido se consolida al sincronizar; offline cada caja ve sus propios movimientos.
  - **Sin sincronización, cada PC es un comercio aislado:** la operación real con varias PCs empieza en la Fase 2.
- **Sincronización:**
  - **Pull** (servidor → local): catálogo, `producto_sede`, precios, categorías, perfiles de la sede, sedes y cajas, configuración. Incremental por `updated_at > last_pulled_at`, con `GET /api/sync/pull` autenticado con el token de la caja, **consultado cada pocos segundos** mientras hay conexión (sin Realtime).
  - **Push** (local → servidor): ventas, ítems, pagos, movimientos de stock, turnos, movimientos de caja, eventos de seguridad. Tabla local `outbox` → `POST /api/sync/push`, con reintentos y backoff.
  - Los IDs son **UUID v7 generados en el cliente**, para que no haya colisiones entre cajas.
  - **Implementación (F2.2):** el cursor del pull es el id de la transacción que escribió cada fila (`cambio_tx`), no `updated_at`: así no se pierde una fila confirmada tarde. El push manda la fila actual de cada entrada del outbox; en lo editable (catálogo, usuarios, sedes, config, turnos, ventas) **gana el cambio más reciente** por `updated_at` (decisión del 21/12). Lo que baja no pisa cambios locales sin enviar.
  - Los movimientos de stock son **append-only**: el stock es la suma de los movimientos, así que no hay conflictos al mergear. El servidor es la fuente de verdad para precios y catálogo.
  - Borrado lógico (`deleted_at`) en todo lo que se sincroniza.
- **Multi-tenant desde el inicio:** todas las tablas llevan `comercio_id` (y `sede_id` / `caja_id` donde corresponde), filtradas **en la API** por el comercio y las sedes de la sesión (no hay RLS: solo la API se conecta a Postgres).
- **Seguridad:**
  - La app desktop **nunca** se conecta a Postgres ni tiene secretos del servidor: habla solo con la API por HTTPS. `DATABASE_URL` y `ENCRYPTION_KEY` viven únicamente en el VPS.
  - **Cada caja vinculada tiene un token de dispositivo** (`dispositivos_caja`), creado por la API al vincular la PC:
    - solo sirve para el pull de lo de su sede y el push de sus operaciones; ninguna operación de gestión;
    - en el servidor se guarda solo su SHA-256; en la PC vive en el **almacén seguro del SO** (Windows Credential Manager vía el crate `keyring`), nunca en SQLite en texto plano;
    - no requiere MFA;
    - se **revoca** al revincular o reemplazar la PC, o desde el panel web. Una sola PC activa por caja.
  - Los certificados ARCA nunca tocan la app desktop.
  - Toda operación sensible (facturar, cambios masivos de precio, gestión de usuarios, vinculación) pasa por la API, que valida el rol.
- **Login:**
  - **En la caja:** todos los roles entran con **PIN local** (hash bcrypt sincronizado; funciona offline). La caja ya sabe su sede y su caja (cabecera "Campus · Caja 3"). **Solo entran los usuarios asignados a esa sede** (`perfil_sedes`); admin y dueño entran en todas.
  - **PIN:** admin, dueño y encargado 6–8 dígitos; cajero 4–6. Sin dígitos repetidos ni secuencias.
  - **Panel web:** dueño y admin con **email + contraseña (argon2id) + MFA TOTP obligatorio**; la sesión es un token opaco en una cookie `httpOnly` (en el servidor, solo su SHA-256). El encargado no accede al panel por ahora.
  - **Fase 1 (sin red):** un asistente de primer arranque crea comercio, Sede 1, Caja 1 y admin, y vincula la PC. **Desde la F2.1 ese asistente queda solo para desarrollo** (ver §3.1).
  - **Bloqueo:** 5 PIN fallidos consecutivos **por caja** → bloqueo de 5 min, duplicándose en bloqueos consecutivos (tope 60 min). Cada intento queda en `eventos_seguridad`.

### 3.1 Instalación y vinculación de cajas (desde F2.1)

- **En producción la app nunca pide crear un comercio.** El asistente de primer arranque (crea comercio, sede, caja y admin locales) queda **solo para desarrollo**, detrás de un flag / build de dev; el build de producción no lo incluye.
- **Comercio, sedes y cajas se crean** desde el panel web (dueño o admin) o desde la app por un admin o dueño de una caja ya vinculada.
- **Primer arranque en producción = pantalla "Vincular esta PC":**
  1. Login con **email + contraseña (+ MFA TOTP)** de un **admin o dueño**.
  2. Elegir la **sede**.
  3. Elegir la **caja**, mostrando **solo las disponibles** (sin una PC activa vinculada).
  4. Se crea el usuario técnico de la caja (`POST /api/cajas/vincular`) y se **descargan** comercio, sede, catálogo con los **precios efectivos de la sede** y los usuarios de esa sede (más admins y dueños).
  5. La PC queda en el **login por PIN**.
- **Internet solo es obligatorio para vincular.** Después la caja funciona offline como siempre.
- **Reinstalación o cambio de PC:** sobre una caja ya vinculada se ofrece **"Reemplazar PC"**, con confirmación explícita. **Revoca el dispositivo anterior** (usuario técnico / refresh token) y registra el evento (`caja_pc_reemplazada`, con quién lo hizo).
- **Permiso `caja.vincular`: admin y dueño** (vincular, revincular y reemplazar PC).

## 4. Roles y permisos

Roles: **admin** (técnico: todo lo del dueño + ARCA y ajustes avanzados), **dueño** (todo lo de negocio en todas sus sedes), **encargado** y **cajero** (limitados a sus sedes asignadas en `perfil_sedes`). En el código el rol del dueño es `duenio` (sin ñ en el enum; en la UI, "Dueño").

| Permiso | Admin | Dueño | Encargado | Cajero |
|---|:-:|:-:|:-:|:-:|
| Vender, abrir y cerrar su propio turno | ✅ | ✅ | ✅ | ✅ |
| Cierre forzado de un turno ajeno (con PIN, auditado) | ✅ | ✅ | ✅ (sus sedes) | ❌ |
| Anular venta / nota de crédito | ✅ | ✅ | ✅ | ❌ (PIN de encargado) |
| Modificar precio en caja; autorizar F6 sobre el tope, F9, apertura manual del cajón y retiros | ✅ | ✅ | ✅ | ❌ (PIN de encargado) |
| Crear productos y editar datos descriptivos (nombre, códigos, categoría, proveedor, unidad); categorías y proveedores | ✅ | ✅ | ✅ | ❌ |
| Precio, habilitación y stock mínimo **propios de una sede** (`productos.valores_sede`) | ✅ (cualquier sede) | ✅ (cualquier sede) | ✅ (solo sus sedes: siempre como valor propio) | ❌ |
| Precio general, costo y margen (`productos.precio_general`) | ✅ | ✅ | ❌ | ❌ |
| Revisar productos creados por encargados (`productos.revisar`) | ✅ | ✅ | ❌ | ❌ |
| Ajustes y mermas de stock (motivo obligatorio) | ✅ | ✅ | ✅ (sus sedes) | ❌ |
| Compras a proveedores y su reparto entre sedes (`compras.gestionar`) | ✅ | ✅ | ❌ | ❌ |
| Envíos a sedes, desde una compra o manuales (`envios.gestionar`) | ✅ | ✅ | ❌ | ❌ |
| Recibir envíos: confirmar cantidades (`envios.recibir`) | ✅ | ✅ | ✅ (sus sedes) | ❌ |
| Actualización masiva de precios (precio general o sedes elegidas) | ✅ | ✅ | ❌ | ❌ |
| Usuarios y asignación de sedes | ✅ | ✅ (no crea ni edita admins) | ❌ | ❌ |
| Sedes y cajas, incluidos los **datos fiscales de cada sede** (razón social, CUIT, condición IVA, punto de venta) | ✅ | ✅ | ❌ | ❌ |
| Ajustes de caja: tope de descuento, stock negativo, autobloqueo, redondeo, pie del ticket, modo de impresión | ✅ | ✅ | ❌ | ❌ |
| Elegir la impresora de la lista + imprimir prueba | ✅ | ✅ | ✅ | ❌ |
| Vincular, revincular y reemplazar la PC de una caja (`caja.vincular`) | ✅ | ✅ | ❌ | ❌ |
| Ajustes avanzados: página de códigos, cajón, balanza | ✅ | ❌ | ❌ | ❌ |
| Certificados de ARCA (subir y renovar, por CUIT) y ambiente | ✅ | ✅ | ❌ | ❌ |
| Reportes | ✅ todas las sedes | ✅ todas las sedes | ✅ sus sedes, sin márgenes ni costos | ❌ (solo su turno) |
| Panel web (email + contraseña + MFA) | ✅ | ✅ | ❌ | ❌ |

Reglas: siempre queda **al menos un admin activo**; nadie se desactiva a sí mismo; el dueño no crea ni edita admins; encargado y cajero solo entran en las cajas de sus sedes.

**Reglas de caja:**
- `F8` (quitar ítem antes de cobrar): libre para el cajero.
- `F6` (descuento): requiere PIN de Encargado/Dueño/Admin, salvo hasta un **tope configurable** (default 0%).
- `F9` (modificar precio): requiere PIN de Encargado/Dueño/Admin.
- **Auditoría obligatoria** en `eventos_seguridad` (con `sede_id`, `caja_id` y `turno_id`) de cada ítem quitado, venta cancelada, cambio de precio, descuento, apertura manual del cajón, reimpresión, cambio de ajustes y gestión de usuarios, con usuario, producto, cantidad, monto y **quién autorizó**.

Implementar los permisos como **constantes en `shared`** (`can(user, 'venta.anular')`) y reforzarlos en la API.

## 5. Modelo de datos (Postgres del servidor — adaptar el espejo en SQLite)

Todas las tablas sincronizables llevan: `id uuid pk`, `comercio_id`, `created_at`, `updated_at`, `deleted_at`, `version int`. Las operativas llevan además `sede_id` y `caja_id`.

**Cantidades en milésimas enteras** (1 unidad = 1000; 1 kg = 1000 g) en todas las capas. `subtotal = round(cantidad × precio_unitario / 1000)` en centavos. Para productos por kg, la caja acepta decimales al ingresar el peso.

**Importes en centavos enteros en todas las capas:** `bigint` en Postgres, `INTEGER` en SQLite y `number` (entero) en TS. La conversión a decimales se hace **solo** al armar los requests a ARCA.

- `comercios`: razón social, CUIT y condición IVA (opcionales hasta configurar ARCA), domicilio, inicio de actividades, ambiente ARCA (`homologacion` | `produccion`).
- `sedes`: comercio, nombre (único por comercio), **código corto** para el ticket (`MED`, `CAM`), domicilio, activa. **Datos fiscales propios opcionales** (decisión del 19/12): razón social, CUIT, condición IVA, inicio de actividades y **punto de venta ARCA** (tipo web services). Cada sede puede ser un contribuyente distinto; una sede sin CUIT propio emite con los datos del comercio (`emisorDeSede` en `shared`). El ticket y el Z salen con el emisor de la sede de la caja.
- `cajas` (antes `terminales`): sede, nombre y número (únicos por sede), último sync, versión de la app, PC vinculada (`dispositivos_caja`).
- `perfiles`: `user_id` (auth.users; null para usuarios solo-PIN), nombre, rol (`admin` | `duenio` | `encargado` | `cajero`), `pin_hash`, activo.
- `perfil_sedes`: perfil ↔ sede (encargados y cajeros; admin y dueño acceden a todas).
- `categorias`, `proveedores`.
- `productos` (nivel comercio): código de barras (único por comercio, admite varios códigos vía `producto_codigos`), nombre, categoría, proveedor, **`unidad_venta` (`unidad` | `kg`)**, `costo`, `margen_bps`, `precio_venta` (**precio general**), `alicuota_iva_bps`, `stock_minimo`, `controla_stock`, `activo`.
- `producto_sede`: producto + sede (único): **habilitado**, `precio_venta` propio opcional (si es null se usa el general), `stock_minimo` propio opcional.
- `historial_precios`: producto, **sede (null = precio general)**, precio anterior, precio nuevo, usuario, motivo, `lote_id` (para actualizaciones masivas).
- `movimientos_stock`: producto, **sede**, caja, tipo (`compra` | `venta` | `ajuste` | `anulacion` | `merma` | `recepcion`), cantidad (±), costo unitario, motivo, referencia (venta_id / compra_id / recepcion_id), usuario. Stock = suma por **(producto, sede)**.
- `compras` + `compra_items`: ingreso de mercadería por remito o factura de proveedor, por sede.
- `turnos` (antes `sesiones_caja`): caja, sede, **usuario dueño del turno**, apertura (monto sugerido por el traspaso, monto confirmado, diferencia de apertura), cierre (arqueo, efectivo que queda en caja), diferencia, estado, cierre forzado (quién y quién autorizó).
- `arqueos_caja`: turno, medio de pago, calculado, declarado.
- `movimientos_caja`: retiros e ingresos de efectivo del turno.
- `ventas`: sede, caja, turno, usuario, **número interno por caja**, fecha, subtotal, descuento, total, estado (`completada` | `anulada`), **datos fiscales**: tipo de comprobante (C/B/A, NC), punto de venta, número, CAE, vencimiento del CAE, `estado_fiscal` (`pendiente` | `autorizado` | `rechazado` | `no_fiscal`), observaciones de ARCA, `intentos`.
- `venta_items`: producto, descripción snapshot, cantidad, precio unitario snapshot, alícuota IVA, subtotal.
- `venta_pagos`: medio (`efectivo` | `debito` | `credito` | `qr_mp` | `transferencia` | `vale`), monto, vuelto. La caja ya no ofrece `credito` (22/12): queda solo por los datos guardados.
- `vales` (append-only): la parte de una venta que se firmó para pagar después (`venta_id`, `numero` = número del ticket, monto). `cobros_vale` (append-only): cada pago, con medio, monto y el turno de la caja que lo cobró. Los dos bajan a todas las cajas del comercio.
- `eventos_seguridad`: append-only; sede, caja, turno, perfil, quién autorizó, tipo, detalle.
- `arca_credenciales`: comercio, **CUIT** (una fila por contribuyente: el de cada sede o el del comercio), certificado y clave privada **cifrados** (AES-256-GCM con `ENCRYPTION_KEY`, que vive solo en el VPS), vencimiento. Se suben y renuevan desde el panel web (admin y dueño), que avisa 30 días antes del vencimiento. **Los certificados nunca se guardan en las PCs** (decisión del 19/12, opción A).
- `arca_tokens`: caché del TA de WSAA (token, sign, expiración) por CUIT y servicio.

Generá las migraciones con Drizzle (`apps/web/db/migrations`), con índices (código de barras, `updated_at`, `comercio_id`, `sede_id`) y una vista o función `stock_actual(producto_id, sede_id)`.


## 6. Módulos funcionales

### 6.1 Caja (pantalla principal — prioridad máxima en UX)
- El foco siempre está en el input de búsqueda/escaneo. El lector USB actúa como teclado: Enter agrega el ítem.
- Búsqueda por nombre con autocompletado, desde la base local (tiene que ser instantánea).
- Atajos de teclado: `F2` cobrar, `F4` cantidad, `F6` descuento, `F8` anular ítem, `Esc` cancelar, `+`/`-` cantidad.
- Cobro con uno o varios medios de pago, cálculo de vuelto, y elección de comprobante (consumidor final por defecto, con opción de CUIT/DNI del cliente).
- Al confirmar: se guarda localmente, se descuenta stock, se encola en `outbox`, se intenta facturar en ARCA y se imprime el ticket.
- Indicador visible de estado: online/offline, ventas pendientes de sincronizar y pendientes de CAE.
- **Vales** (decisión del 22/12): medio de pago "Vale" para lo que el cliente (un empleado o un conocido) se lleva y paga después. **Es una venta** (se factura con la regla general en la Fase 3); no se elige a la persona: firma el vale impreso (número del ticket, detalle, lo que pagó, lo que debe, firma y aclaración) y el kiosco lo guarda. Cualquier usuario cobra un vale desde "Vales" (total o parcial, con cualquier medio menos vale): el dinero entra a su turno abierto y al arqueo; el Z muestra "Quedaron en vale" y "Pagos de vales". Sin límite de monto. Se cobra en cualquier caja del comercio. **F3 = Vale** deja toda la venta en vale sin cobrar (con confirmación); si la venta es toda en vale, el único papel es el vale (no sale ticket aparte).

### 6.2 Productos y precios
- ABM con validación Zod. Catálogo a nivel comercio; por sede (`producto_sede`): habilitado, precio propio opcional y stock mínimo propio.
- **Importación CSV** de productos (nombre, códigos, categoría, proveedor, costo, margen o precio, stock inicial) **en el panel web**, con previsualización y errores por fila. Exportación y Excel en la Fase 4.
- **Costo único a nivel comercio** (no por sede); solo lo editan dueño y admin.
- **Encargado y precios:** puede crear productos y editar los datos descriptivos. Si edita precio, habilitación o stock mínimo, se guarda **siempre como valor propio de su sede** (`producto_sede`), nunca el general.
- **Producto creado por un encargado:** queda habilitado **solo en su sede**. El precio que carga se guarda como general (es obligatorio) y además como precio propio de su sede; en las demás sedes se crean filas "deshabilitado". El **stock mínimo** que cargue queda **solo como mínimo de su sede** (el general queda en 0). Puede cargar stock inicial en su sede y venderlo en el momento (caso excepcional: lo normal es que la mercadería llegue por envío del dueño). Queda **pendiente de revisión**: dueño y admin tienen la vista "Productos pendientes de revisión" con la acción **revisar**, que lo marca como revisado y permite habilitarlo en otras sedes, ajustar el precio general y quitar el precio propio; la revisión queda como evento (`producto_revisado`).
- Precio = costo × (1 + margen). Se puede editar cualquiera de los dos y se recalcula el otro, con redondeo configurable (a $10, $50, $100).
- **Actualización masiva** (Admin y Dueño, desde la caja o el panel web): filtrar por categoría o proveedor → aplicar un % o un monto → elegir el **destino**: **precio general** (afecta a las sedes sin precio propio) o **sedes X e Y** (escribe el precio propio de esas sedes) → **previsualizar** antes/después → confirmar. **Nunca se pisa en silencio un precio propio de sede**: si el destino es el precio general, se muestran las sedes con precio propio y se ofrece aparte quitarlos. Se guarda en `historial_precios` con un `lote_id`; las cajas lo reciben en el próximo pull, en segundos si están online.

### 6.3 Stock
- Por **sede**. **No hay depósito central:** el dueño compra la mercadería y la distribuye directo a las sedes.
- **Compras** (dueño/admin, `compras.gestionar`): proveedor, ítems, cantidades y costo; **actualizan el costo del producto** (costo único del comercio).
- **Distribución** en la misma compra: cada ítem se reparte entre sedes (ej. 48 unidades → Medrano 20, Campus 28). La suma repartida debe igualar lo comprado, o quedar explícito un "sin asignar".
- **Envíos** (`envios.gestionar`): al confirmar la compra se genera un envío por sede (tipo remito), con estado `pendiente` → `recibido`. También hay envíos manuales sin compra. A futuro, **transferencias entre sedes** con el mismo mecanismo.
- **Recepción** (`envios.recibir`: encargado de la sede, dueño o admin): confirma las cantidades recibidas y **recién ahí entra el stock a la sede**. Las diferencias entre lo enviado y lo recibido quedan como evento y visibles para el dueño.
- **Ajustes y mermas** (admin, dueño, encargado en sus sedes) con motivo obligatorio.
- Alertas de stock mínimo (el de la sede, si está definido) y listado de faltantes para hacer el pedido.
- **Stock negativo configurable en Ajustes:** `permitir` | `avisar` (default) | `bloquear`.
- Historial de movimientos por producto y sede.
- **Dónde va cada parte (0.7.0, 24/12):**
  - **Panel web, "Compras":** nueva compra (proveedor existente o nuevo, comprobante, fecha, ítems con cantidad, costo y reparto por sede; muestra lo "sin asignar"), envío sin compra, lista de envíos con lo enviado y lo recibido (las diferencias se marcan en rojo) y **anular** un envío pendiente. La compra cambia el costo y anota el cambio en el historial de precios; el precio de venta no cambia (el margen se recalcula).
  - **Caja, "Envíos":** los envíos pendientes de la sede; se carga lo que llegó (vacío = lo enviado) y, si algo no coincide, una nota obligatoria. La recepción sube al servidor, que marca el envío como recibido; un envío se recibe una sola vez.
  - **Caja, "Stock e historial"** (desde el producto, `stock.gestionar`): sumar o restar por conteo, merma, y la lista de movimientos de la sede.
  - **Caja, Productos → "Faltantes":** activos que controlan stock y están en su mínimo o debajo.

### 6.4 Caja / turnos
- **Varios turnos por día por caja, cada uno de un usuario** (por ejemplo 8–12, 12–17 y 17–22). Solo el dueño del turno vende en él.
- **Apertura:** el monto inicial viene precargado con el efectivo que dejó el turno anterior; el que entra lo confirma o declara otro monto, y la diferencia queda registrada en su turno.
- **Durante el turno:** retiros e ingresos de efectivo con motivo (el cajero necesita PIN de encargado para retirar).
- **Cierre:** arqueo por medio de pago (declarado vs calculado; la diferencia queda atribuida a ese turno y usuario) y declaración del efectivo que queda en caja para el turno siguiente. Z del turno imprimible.
- **Turno abierto de otra persona:** si otro usuario inicia sesión en esa caja, primero debe cerrarse ese turno: por su dueño, o con **cierre forzado** por encargado/dueño/admin con PIN (queda registrado).
- **Cierre del día** por caja (suma de sus turnos; Z diario imprimible) y **consolidado por sede** en el panel web.

### 6.5 Reportes
- **Por turno y por empleado:** ventas, diferencias de arqueo, ítems quitados, ventas canceladas, descuentos y aperturas manuales del cajón (en la caja y en el panel web).
- Ventas por día/rango, sede, caja, producto, categoría, cajero y medio de pago.
- Margen bruto, ranking de productos y productos sin rotación. **Los productos sin costo** (creados por encargados y todavía no revisados) **se marcan o se excluyen con un aviso** en los reportes de margen hasta que se revisen.
- En el panel web, cada reporte muestra la **hora de la última sincronización de cada caja**.
- Exportación a CSV/Excel.

### 6.6 Impresión
- Ticket térmico de 80 mm con ESC/POS: los bytes se arman en TypeScript (encoder propio, testeado) y un **comando Rust en Tauri** los envía. Fase 1: **impresora Windows en modo RAW**. Puerto COM y red (TCP 9100) quedan para cuando se confirme el modelo de impresora del cliente.
- Si la venta tiene CAE: imprimir los datos fiscales obligatorios y el **QR de ARCA** (JSON en base64 según la especificación de ARCA).
- Configurar impresora y ancho desde Ajustes. Encabezado con el comercio y la sede; número de ticket con sede y caja (`CAM-C03-000123`).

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
- **Impresión de las facturas que salieron después** (pedido del usuario, 22/12): cuando vuelve internet y se autorizan las pendientes, la caja pregunta "¿Imprimir las N facturas que no salieron?" (Sí / No; las que no se imprimen quedan para reimprimir desde el historial). Si hay otro proceso en curso (un cobro, un diálogo abierto, el cierre de turno), la pregunta espera a que la caja quede libre.
- Ambiente por comercio: homologación (`wsaahomo` / `wswhomo`) o producción. **Todo el desarrollo y los tests se hacen en homologación.**
- Para el SOAP: cliente propio liviano (`fetch` + XML con `fast-xml-parser`). No depender de SDKs pagos.

## 8. API (además de ARCA)
- `POST /api/sync/push`: recibe lotes del outbox de una caja autenticada (rol `caja`), valida con Zod, hace upsert idempotente por UUID y devuelve los IDs aceptados y rechazados. `comercio_id`, `sede_id` y `caja_id` salen del token de la caja, nunca del body.
- `GET /api/sync/pull?desde=`: lo de la sede de la caja cambiado después de `desde` (token de la caja). La caja lo consulta cada pocos segundos si está online.
- `POST /api/auth/login`, `POST /api/auth/mfa` (enrolar y verificar TOTP), `POST /api/auth/logout`: sesión del panel y de la pantalla "Vincular esta PC".
- `GET /api/sedes` (Admin y Dueño): sedes con sus cajas y si cada una tiene una PC vinculada (la app la usa para elegir la caja).
- `GET /api/caja/yo` (token de la caja): para que la PC confirme que su vinculación sigue vigente.
- `POST /api/cajas/vincular` (Admin y Dueño, con MFA): crea el token de dispositivo de la caja y devuelve lo necesario para la descarga inicial. Con `reemplazar: true` sobre una caja ya vinculada, **revoca el dispositivo anterior** y registra `caja_pc_reemplazada`.
- `POST /api/cajas/:id/revocar` (Admin y Dueño): revoca la PC vinculada a la caja.
- `POST /api/precios/actualizacion-masiva` (Admin y Dueño).
- `POST /api/usuarios` (Admin y Dueño): alta de usuarios.
- Todas se arman con `apiRoute()`: validan la sesión (o el token de la caja) y el rol; las sesiones de dueño y admin exigen MFA verificado.

## 9. Panel web (`apps/web`)
- Login propio (email + contraseña), **solo Dueño y Admin**, con **MFA TOTP obligatorio** (enrolamiento la primera vez; sin MFA verificado no hay acceso). Bloqueo por intentos fallidos.
- Estado de cada sede: cajas, turnos abiertos y **última sincronización** de cada caja.
- Reportes online: ventas, turnos, arqueos y auditoría por sede, caja y empleado.
- Precios por sede (individual y masivo), catálogo e **importación CSV**, usuarios y sedes asignadas, sedes y cajas (vinculación y revocación).
- Configuración ARCA: subida y renovación del certificado .crt y la .key **por CUIT**, con aviso de vencimiento (admin y dueño).

## 10. Calidad
- ESLint + Prettier y `tsc --noEmit` en CI.
- **Vitest** para `shared` (precios, IVA, redondeos, permisos), sync y la construcción de requests de ARCA (con mocks de los XML de respuesta).
- Playwright opcional para el flujo de caja.
- Variables de entorno documentadas en `.env.example` (`.env` y `.env.local` nunca se commitean) (`DATABASE_URL`, `ENCRYPTION_KEY`, `VITE_API_URL`).
- README con: setup local, base de desarrollo local, migraciones (`pnpm db:migrate`), despliegue y backups del VPS, cómo buildear el `.exe` y cómo publicar una actualización.

## 11. Fases

1. **Fase 0 – Setup:** monorepo pnpm, Tauri 2 + React + Tailwind + shadcn, Next.js, paquete `shared`, proyecto Supabase con migraciones base (reemplazado por Postgres propio el 21/12/2026) y CI que buildea el `.exe` en `windows-latest`.
2. **Fase 1 – MVP local (sin red):** SQLite local, login por PIN, roles, ABM de productos, pantalla de caja completa, ticket no fiscal, **modelo multi-sede (comercio → sedes → cajas) y turnos por empleado**. Lo demás (stock, importación CSV) se reordena detrás del sync para llegar antes al panel web; ver `PROGRESS.md`.
3. **Fase 2 – Servidor propio + sync:** Postgres y API en el VPS, esquema completo con sede/caja, vinculación de cajas (token de dispositivo por caja), outbox push / pull periódico, panel web con MFA (estado, reportes, precios por sede, catálogo, usuarios, sedes y cajas, importación CSV).
4. **Fase 3 – ARCA:** WSAA + WSFEv1 en homologación, punto de venta por sede, cola de pendientes, notas de crédito, QR fiscal en el ticket y configuración de certificados.
5. **Fase 4 – Extras:** reportes avanzados, Mercado Pago QR, exportación, auto-update y hardening.

> **Cambio de alcance (17/11/2026):** multi-sede + turnos por empleado + acceso remoto. El orden vigente de bloques está en `PROGRESS.md`.
