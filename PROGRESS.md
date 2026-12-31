# Progreso — Kiosco POS

Estado vivo del proyecto. Se actualiza al cerrar cada fase (y cuando cambia algo relevante entre fases). La especificación está en [`PROJECT_SPEC.md`](./PROJECT_SPEC.md); las reglas para agentes, en [`CLAUDE.md`](./CLAUDE.md).

| Fase                    | Estado                                                       | Cierre     |
| ----------------------- | ------------------------------------------------------------ | ---------- |
| 0 — Setup               | ✅ Completa                                                  | 17/11/2026 |
| Ajustes pre-Fase 1      | ✅ Completos y verificados en maxiKiosco                     | 18/11/2026 |
| 1 — MVP local (sin red) | 🚧 En curso: bloque 7 cerrado (19/12)                        | —          |
| 2 — Servidor + sync     | 🚧 F2.1–F2.3 ✅; panel web con CRUD completo; falta probar S | —          |
| 3 — ARCA                | 🚧 Hecho (0.8.x): servidor + caja; sin probar contra ARCA    | —          |
| 4 — Extras              | Pendiente                                                    | —          |

## ▶ Dónde quedamos (31/12/2026, macOS)

**Validaciones del panel (31/12, rama `fix-validaciones`, sin desplegar):**

- **Inicio de actividades obligatorio para los datos fiscales:** una sede con identidad fiscal (razón social / CUIT / condición / punto de venta) debe tener la fecha de inicio de actividades. Se valida en el formulario (error inline "Ingresá la fecha de inicio de actividades"), en la API (`datosFiscalesPanelSchema` en `lib/server/panel/sedes.ts`, 400 con el mismo mensaje) y en la activación (`faltantes()` la incluye → no se activa sin fecha, y las sedes que ya facturan muestran el aviso en Facturación). **Crear/editar una sede sin datos fiscales sigue funcionando.** `packages/shared` quedó **igual que main**: la obligación vive solo en el panel para no tocar las cajas ni la sincronización.
- **PIN en secuencia (1234) y otros `.parse()` dentro de handlers:** `errorResponse` mapea cualquier `ZodError` a 400 `validacion` (antes caía al 500 genérico). Cubre usuarios, precios y existencias.

**Medios de cobro — crédito (decisión 31/12):** **no se agrega crédito.** Las ventas con tarjeta de crédito por posnet se cargan como **débito** (es el único medio de tarjeta en el cobro: `MEDIOS_COBRO_VENTA` = efectivo, débito, transferencia, vale). `credito` sigue en el enum `MEDIOS_PAGO` (datos históricos) pero fuera del cobro y del cierre, como se decidió el 22/12. Si algún día se suma: agregar `'credito'` a `MEDIOS_COBRO_VENTA` y su tecla en `cobro-dialog.tsx` (no hace falta migración; el enum ya lo tiene), y actualizar la app de las cajas instaladas.

## ▶ Dónde quedamos (27/12/2026, macOS)

**Permisos y mejoras del panel (27/12, web; falta desplegar):**

- **Roles:** el **encargado** ya no elige impresora (`ajustes.impresora`) ni ve reportes (`reportes.ver`) — pasaron a admin/dueño. Conserva anular, precios/stock de su sede, recibir envíos, cierre forzado y su propio cierre. Matriz en `packages/shared/src/roles.ts` y `PROJECT_SPEC.md §4`. Ver [[acceso-panel-credenciales]].
- **7 · Export para el contador:** Reportes → "Facturas para el contador (CSV)": comprobantes autorizados del rango (fecha, comprobante, PV, número, CAE, vto, neto, IVA, total).
- **4 · Códigos de recuperación 2FA:** al enrolar el 2FA se generan 10 códigos de un solo uso (se muestran una vez); en el login se puede usar uno en lugar del TOTP; en "Mi cuenta" se ven cuántos quedan y se regeneran. Tabla `codigos_recuperacion` (**migración 0025**). Solo SHA-256.
- **3 · Alertas por mail:** `pnpm --filter @kiosco/web monitoreo` (cron cada 15–30 min) avisa por mail facturas rechazadas o atascadas. Config por env (`ALERTA_SMTP_URL`, `ALERTA_EMAIL_DESTINO` → el mail del dueño) en `apps/web/.env.local`; clave de aplicación de Gmail. README actualizado.
- **Avisos con react-toastify (27/12, web):** **todos** los mensajes del panel (éxito, error, info) son toasts (`lib/toast.ts` → `avisarExito`/`avisarError`/`avisar`; `<Toaster>` en el layout). Incluye errores de carga (vía `useMe`/estado booleano + un estado neutro "No se pudo cargar"), validaciones de formulario y la guía del autocompletar de ARCA (toast info persistente). Arreglado el bug de `/sedes`: borrar una caja con PC vinculada mostraba el error reemplazando toda la página (estado `error` compartido con la carga); ahora la acción toastea y la página queda intacta. Cubierto con test server (`panel.test.ts`: borrar caja con PC → 409 `caja_con_pc`). Validaciones de la API en español (`z.config(z.locales.es())`). El desktop ya usaba **sonner** (misma lógica, validación por campo inline); no se tocó.
- **Backups a Drive (27/12, hecho en el VPS):** `deploy/backup-db.sh` con rclone a `drive:BACKUPS-VPS/KIOSCO-DIEGO` (cliente OAuth propio de Google por rate-limit del compartido), `~/.pgpass`, cron 3:15. **Pendiente:** rotar las credenciales de Google (quedaron en el chat).
- **Pendiente de desplegar:** `./deploy/deploy.sh` (aplica **0025** y publica). Para las alertas: cargar las vars de mail y el cron en el VPS. Decisiones del usuario: restore drill (martes), prueba ARCA real (28/12), "vender sin stock" ya existe (Ajustes), no se vende por peso, Medrano = etapa 2.

## ▶ Dónde quedamos (26/12/2026, macOS)

**App renombrada a "Albert" (26/12):** `APP_NAME`, panel, login, 2FA, y el desktop (`productName`/`publisher`/ventana/instalador, v0.8.6). El `identifier` sigue `ar.kiosco.pos` (no se pierde base ni token; reinstalación manual una vez por PC). Logo Albert Einstein ya estaba. Release "Albert v0.8.6" publicado.

**Tanda de cambios del panel (26/12, todo web, tests y build en verde):**

- **Usuarios:** CRUD en popups (alta/edición/baja con confirmación), editar rol, y **email + contraseña para admin/dueño** (antes el alta solo creaba el PIN y no podían entrar al panel; reset de clave aparte). El login ya exigía rol admin/dueño (`panel.acceso`). Eventos nuevos → migración `0023`.
- **Proveedores y Categorías:** CRUD con popups (`GestionTaxonomia`).
- **Compras:** proveedor por lista; luego **combobox con buscador**.
- **Productos:** importar CSV colapsable + descargar modelo; alta/edición en popup; **editar códigos de barra** desde el panel (diff contra los actuales); en la edición, los códigos se cargan **escaneando** (chips + Enter). Categoría por combobox.
- **Sedes:** **desvincular PC** (revoca el dispositivo, la caja queda libre) y muestra el **nombre de la PC** (hostname, el desktop ya lo enviaba). Evento `caja_desvinculada` → migración `0024`.
- **Reportes:** filtros colapsables, sin atajos hoy/7/30, botón **Limpiar**, cortes con **gráficos** (recharts).
- **Combobox con buscador** (`components/ui/combobox.tsx`) en proveedor/categoría (compras, productos alta/edición, stock).
- **Pendiente de desplegar:** el commit de combobox + escaneo (`b53bc41`) es posterior al último deploy; hay que redeployar. Las migraciones `0023`/`0024` solo agregan valores de enum de auditoría.
- **Vale = efectivo para ARCA (26/12, v0.8.7):** el vale es fiado (se paga otro día, sin comprobante al cobrarlo), así que una venta solo con vale **no se factura y queda fuera de ARCA**; sale solo el papel para firmar. Mixta (ej. débito + vale) sí factura por el pago real. Criterio `medio not in ('efectivo','vale')` en `fiscal.ts` (caja) y `crearComprobantesPendientes` (servidor). Ver [[efectivo-comanda-no-arca]].

**Resiliencia verificada (27/12, consulta del usuario — sin cambios de código):**

- **Corte de luz:** todo persiste en SQLite local; cada venta es atómica, no se pierde nada cobrado. Al reabrir (`arranque.tsx`) el **turno sigue abierto** (`turnoAbierto`) y el **carrito a medio armar** se audita y se ofrece recuperar/descartar (`auditarCarritoHuerfano` → cartel en `caja-page.tsx`). Hay que reingresar el **PIN** (la sesión no queda abierta a propósito); la caja sigue vinculada (token en el keyring del SO).
- **Corte de internet:** se sigue vendiendo offline (venta local + ticket en el momento). La factura fiscal **no** se puede emitir offline (el CAE lo da ARCA); queda **encolada** y sale cuando vuelve la conexión: la venta sincroniza, el servidor pide el CAE a ARCA, la factura autorizada baja y se imprime. La caja nunca habla con ARCA directo (solo con el servidor).
- **Aviso de factura pendiente al volver internet:** `FacturasPendientes` (polling cada 15s) ofrece imprimir las que ARCA autorizó, pero el cartel **se abre solo con el carrito vacío** (`vacio`), así que **no interrumpe una venta**; además hay botón manual en la barra y "Más tarde" (pospone 10 min).

## ▶ Dónde quedamos (24/12/2026, macOS)

**Cambio de backend (decisión del usuario, 21/12): sin Supabase.** Postgres + API propia (Next.js) en el VPS del usuario (Ubuntu 24.04, 2 GB, ya tiene Postgres 18, Node 22 con nvm, pm2, nginx y certbot; no es el de clapton). URL provisoria: `https://kiosco.salvacastro.com.ar`. Build en el VPS. Backups diarios a Google Drive con rclone, sin copia en el VPS. Las cajas sincronizan solo por la API (pull periódico, sin Realtime). MySQL descartado.

**F2.1a hecho (sin desplegar todavía):**

- Esquema Postgres en Drizzle (`apps/web/lib/server/db/schema.ts`): comercios, sedes (con datos fiscales), cajas, perfiles (con `email` para el panel), perfil_sedes, eventos_seguridad, y las nuevas `credenciales` (argon2id + TOTP cifrado), `sesiones` y `dispositivos_caja` (tokens solo como SHA-256; una PC activa por caja).
- Migraciones `0000_inicial` + `0001_triggers` (`tocar_fila`, append-only). Probadas en PGlite (test en la CI) y en Postgres 17 real (dos veces, idempotente).
- `apiRoute()` ahora resuelve sesiones propias (Bearer o cookie `kiosco_sesion`), exige MFA verificado y chequea `Origin` en escrituras con cookie (CSRF). Probado con `next dev` contra Postgres real: sin token, Bearer, cookie, sin MFA y token inventado.
- Scripts: `pnpm db:generate`, `pnpm db:migrate`, `pnpm admin:crear` (comercio + admin con contraseña y PIN; probado).
- `deploy/`: nginx, pm2 (`127.0.0.1:3010`), `deploy.sh` (pull → build → migraciones → reload) y `backup-db.sh` (pg_dump → rclone a Drive, 14 días). Pasos en el README, "Despliegue en el VPS".
- Se eliminaron `supabase/`, supabase-js, el CLI, el seed y `db:seed:clean`. maxiKiosco queda sin uso (sus datos eran de prueba; no se migran).

**F2.1a desplegado en el VPS (21/12):** DNS, deploy, `admin:crear`, nginx y HTTPS OK (lo hizo el usuario). Backups con rclone a Drive: en curso.

**F2.1b hecho (21/12, falta desplegar y probar en el VPS):**

- Login del panel: `/api/auth/login` (argon2id; 5 fallos seguidos → bloqueo de 15 min; solo admin y dueño), `/api/auth/mfa/enrolar` (QR; secreto TOTP cifrado con AES-256-GCM y `ENCRYPTION_KEY`, ligado al perfil), `/api/auth/mfa/verificar` (rota el token; sesión de 12 h; el mismo código no se puede reusar) y `/api/auth/logout`. Cookie `httpOnly`, `SameSite=Lax`, `Secure` en producción; `Origin` obligatorio en el login y en escrituras con cookie.
- Auditoría del panel en `eventos_panel` (append-only). Migraciones `0002_panel` y `0003_eventos_panel_append_only`.
- `GET/POST /api/sedes` y `POST /api/sedes/:id/cajas` (con `sedeSchema` y `cajaSchema` de `shared`; duplicados → 409 con mensaje).
- Páginas `/login` (3 pasos) y `/` (sedes y cajas, crear sede y caja, salir).
- Probado: 7 tests con PGlite (bloqueo, rotación de token, replay del código, vencimiento, aislamiento entre comercios) y E2E con `next dev` y Postgres real (login, MFA, CSRF, `comercio_id` rechazado, sede y caja, logout).
- Renombrado `ARCA_ENCRYPTION_KEY` → `ENCRYPTION_KEY` (cifra el TOTP y, en la Fase 3, los certificados).

**F2.1b desplegado (21/12):** el usuario entró al panel en el VPS (login + TOTP + HTTPS OK).

**F2.1c hecho (21/12, versión a probar: 0.4.0; falta desplegar el servidor):**

- Servidor: `POST /api/cajas/vincular` (admin/dueño con MFA; token de dispositivo, solo su SHA-256 en `dispositivos_caja`; 409 `caja_ocupada` o `reemplazar: true`, que revoca la PC anterior; eventos `caja_vinculada` / `caja_pc_reemplazada`), descarga inicial (comercio, sedes, cajas, usuarios con PIN de la sede + admin/dueño, `perfil_sedes`; sin emails), `cajaRoute()` con el token de la caja y `GET /api/caja/yo`. Login y verificación aceptan `x-kiosco-cliente: caja` (token en el cuerpo, sin cookie). Migración `0004_eventos_vinculacion`.
- App: pantalla "Vincular esta PC" (login, TOTP o enrolamiento, sede, caja, "Reemplazar PC" con confirmación) en `/vincular`; sin caja vinculada, el arranque va ahí. El asistente local (`/setup`) existe solo en desarrollo. Las llamadas van por Rust (`servidor.rs`: reqwest + rustls; la sesión del admin queda en memoria y se revoca al vincular; el token de la caja va a `keyring`). La descarga se escribe en un batch, sin outbox, y solo en una base vacía. CSP sin dominios externos.
- Probado: 3 tests de vinculación con PGlite, 3 de la descarga en SQLite, 3 de Rust; E2E del servidor con curl como caja (login, MFA, vincular, `/api/caja/yo`, el token de la caja no sirve como sesión, `caja_ocupada`, reemplazo revoca el token viejo) y la descarga real aplicada en SQLite. **No probado en la app real** (el usuario lo prueba en Ubuntu).
- **Pendiente para F2.2:** la base local de desarrollo (creada con el asistente) no se puede vincular; los productos todavía no bajan del servidor.

**F2.2a hecho (21/12, solo servidor):** tablas de catálogo y operación en Postgres (migraciones `0005_sync` y `0006_sync_triggers`), claves compuestas `(comercio_id, id)` para que nada apunte a otro comercio, `POST /api/sync/push` (por fila: valida, chequea comercio/sede/caja del token, upsert idempotente; en catálogo, usuarios, sedes, config, turnos y ventas **gana el cambio más reciente** por `updated_at`; un usuario del panel no cambia de rol ni se da de baja desde la caja) y `GET /api/sync/pull` (cursor por id de transacción, `cambio_tx`: no se pierde una fila confirmada tarde; paginado de a 500; usuarios con PIN sin email; stock de la sede, también el de la propia caja). `dispositivos_caja.ultimo_uso_en` = última sincronización. Decisiones del usuario (21/12): 1A (la caja envía catálogo, gana el más reciente) y 2A (las bases del asistente no se suben: se arranca de cero).

**F2.2b y F2.2c hechos (21/12, versión a probar: 0.5.0):**

- Caja (`src/sync/`): cada 5 s (15 s sin conexión) envía la cola en lotes de 200 leyendo la **fila actual** de cada entrada (una vez por fila aunque tenga varios cambios) y después baja los cambios página por página, guardando el cursor en `sync_state`. Lo que baja no pisa filas con cambios locales sin enviar; si una fila choca en la base local (por ejemplo, un nombre repetido), se aplica el resto y se anota el error. Rechazos del servidor: se reintentan en 30 s, 1 min, 2 min… hasta 30 min, con el motivo a la vista. Llave revocada: deja de sincronizar y avisa ("PC desvinculada"); la caja sigue vendiendo.
- Los movimientos de stock de otras cajas llegan sin `venta_id` (esa venta no está en esta PC): solo importa la cantidad. Los usuarios sin PIN llegan con `pin_hash = '!'` (`SIN_PIN`): no se listan en el login ni pueden entrar.
- Pie de la pantalla de venta: "Sincronizado", "Enviando · N pendientes", "Sin conexión", "N con error" (el motivo en el tooltip) o "PC desvinculada".
- Panel: cada caja muestra hace cuánto sincronizó y la versión de su app (sale del User-Agent).
- Probado: test de punta a punta con dos cajas reales (SQLite) contra el servidor real (PGlite) por JSON (producto de A a B con stock, venta en B que baja el stock en A, edición simultánea donde gana el más reciente en las dos, vuelta sin cambios), tests de la cola y de aplicar, y prueba HTTP contra `next dev` + Postgres. ✅ **Probado por el usuario en la app real** (21/12, Ubuntu, 0.5.0 contra el VPS desplegado): vincular, producto, venta, pie "Sincronizado" y "sincronizó hace…" en el panel.
- Pendiente: pantalla de detalle de errores de sincronización para el admin; compras (S) todavía no sincronizan.

**Fix 0.5.1 (22/12), encontrado en la prueba con dos PCs (notebook + PC de la oficina, CAMPUS):**

- **Sin internet la app quedaba en blanco** (caja, producto, sugerencias y login): React Query pausa consultas y escrituras cuando el SO dice "sin conexión" (`networkMode: 'online'` por defecto), y acá todo lee la base local. Ahora `networkMode: 'always'` (`src/lib/query-client.ts`, con test). Venía de la Fase 1: nunca se había probado sin red.
- **Una PC que reemplaza a otra no bajaba el stock de su propia caja** (el pull salteaba los movimientos de la caja que pide). Ahora baja todos los de la sede; la caja los inserta con do-nothing, así que no se cuentan dos veces. Test de punta a punta nuevo.
- Prueba del usuario con dos PCs: producto, stock, conflicto de precio y panel OK; sin conexión falló por el primer bug. ✅ **0.5.1 probada por el usuario** (22/12, dos PCs Ubuntu, servidor desplegado): sin internet busca, vende, abre productos y vuelve a entrar con PIN; al reconectar sincroniza.

**Vales hecho (22/12, versión a probar: 0.6.0):** pedido del usuario: sacar "Crédito" y agregar el vale (es una venta que se paga después; no se elige a la persona, firma el papel).

- Caja: medio "Vale" (tecla V) combinable con otros; al cobrar se imprime siempre el vale para firmar. Pantalla **Vales** (menú, todos los usuarios): pendientes y pagados, búsqueda por número, **Cobrar** total o parcial con recibo; el dinero entra al turno y al arqueo. Z con "Quedaron en vale" y "Pagos de vales". Crédito fuera del cobro y del cierre.
- Datos: `vales` y `cobros_vale` (append-only) en SQLite (migración `0008_vales`, reconstruye `venta_pagos` y `arqueos_caja` por el CHECK del medio) y en Postgres (`0007_vales` con `ALTER TYPE medio_pago ADD VALUE 'vale'`, `0008_vales_triggers`). Bajan a todas las cajas del comercio. El servidor no rechaza un pago que supere lo pendiente (dos cajas sin internet podrían cobrar el mismo vale y la plata es real); la caja sí lo impide.
- Probado: tests de la caja (venta mixta con vale, impresión, pago parcial y total, arqueo y Z, sin turno), de punta a punta (vale en la caja A cobrado en la B, pagado en las dos), del servidor (alcance, medio inválido, pull a otra sede) y de migraciones; migraciones en Postgres real local (dos veces) y la de SQLite sobre una base con datos. **No probado en la app real.**

**S (stock) hecho (24/12, trabajo autónomo; versión a probar: 0.7.0; falta desplegar el servidor):**

- **Catálogo de Campus** (commit `2fb4fe8`): códigos cortos de 1 a 3 dígitos e **importación de productos por CSV** en el panel (`/productos`: vista previa, errores por línea, sede para el stock inicial, confirmar). El CSV de Campus ya está armado en `~/Downloads/kiosco-importar/productos-campus.csv` (533 filas, 515 válidas) con las notas en `revisar.txt` (en la Mac).
- **Compras y envíos (panel, `/compras`):** compra con proveedor (existente o nuevo), comprobante, fecha, ítems con costo y reparto por sede (muestra lo "sin asignar"); actualiza el costo (historial de precios con motivo "compra"; el precio no cambia) y genera un envío numerado por sede. Envío sin compra. Lista de envíos con enviado/recibido y diferencias en rojo; **anular** un envío pendiente. API: `/api/compras`, `/api/envios`, `/api/envios/:id/anular`, `/api/proveedores`.
- **Recepción (caja, menú "Envíos", `envios.recibir`):** se carga lo que llegó (vacío = lo enviado, 0 = no llegó); si no coincide, nota obligatoria. Recepción + movimientos `recepcion` + outbox en un batch. El servidor rechaza recibir un envío anulado, de otra sede o por segunda vez, y marca el envío como recibido (baja a las demás cajas de la sede).
- **Ajustes y mermas + historial (caja, producto → "Stock e historial", `stock.gestionar`):** sumar/restar por conteo o merma, con motivo; lista de movimientos de la sede.
- **Faltantes (caja, Productos → filtro "Faltantes"):** activos que controlan stock con stock ≤ mínimo (el de la sede si lo tiene).
- Datos: Postgres `0010_stock_envios` + `0011_stock_envios_triggers` (compras, compra_items, envios, envio_items, recepciones; `movimientos_stock.recepcion_id` con check `tipo = recepcion ⇔ recepcion_id`). SQLite `0009_stock_envios` (reconstruye `movimientos_stock` y la vista `stock_actual`; drizzle-kit generó un `INSERT … SELECT` con la columna nueva y hubo que corregirlo a mano antes de publicar). Las cajas 0.6.x siguen sincronizando contra el servidor nuevo (`recepcion_id` es opcional en el push).
- Probado: 6 tests del servidor (compra → costo, envíos por sede, pull por sede, recepción con diferencias, duplicada, de otra sede, anulada, aislamiento entre comercios), migraciones en PGlite, 5 tests de la caja, test de Rust de la migración con datos y **de punta a punta** (compra en el panel → envío en las dos cajas → recibe A → baja a B con el stock y el costo). `next build` OK. **No probado en la app real ni contra Postgres real.**
- Fuera de este bloque: el panel todavía no tiene reportes (se sacó el link) ni editar productos (solo importar y listar); compras sin editar ni anular (append-only: se corrige con un envío/ajuste).

**Fase 3a, facturación en el servidor (24/12, trabajo autónomo; sin desplegar, sin probar contra ARCA):**

- **Cómo funciona:** cada venta completada de una sede que factura (`sedes.facturacion_desde`, se activa desde el panel) genera un comprobante en `comprobantes` (tabla del servidor; baja a las cajas de la sede). Monotributo → Factura C; Responsable Inscripto → **Factura B** a consumidor final, con el IVA desglosado **por alícuota** (el descuento de la venta se reparte en proporción). Una venta anulada con factura autorizada → **nota de crédito** asociada; si se anuló antes de facturarse, no sale nada.
- **Numeración segura:** una secuencia (CUIT, ambiente, punto de venta, tipo) a la vez con un lease en `arca_secuencias`; el número se guarda como `en_proceso` **antes** de pedir el CAE. Si se corta sin respuesta, el reintento primero consulta a ARCA (`FECompConsultar`): nunca se saltea ni se duplica un número. Un rechazo no consume el número. Ventas de días atrás (sin internet) salen en orden, con la fecha mínima que acepta ARCA (5 días atrás o la del último comprobante).
- **Ticket de acceso (WSAA)** cacheado y cifrado en `arca_tokens`. Si ARCA responde que el certificado ya tiene uno vigente (el sistema viejo prendido), queda pendiente con ese aviso y se reintenta solo.
- **Cuándo se factura:** al subir ventas (push), en cada pull de las cajas (como mucho una vez por minuto) y cuando la caja lo pide para imprimir (`POST /api/arca/facturar`, para la F3b).
- **Panel → Facturación** (`/facturacion`): ambiente (homologación ↔ producción, solo sin pendientes), certificados (.crt + .key: se valida que la clave corresponda, que no esté vencido y el CUIT; la clave queda cifrada con `ENCRYPTION_KEY`; aviso a 30 días del vencimiento), activar o desactivar cada sede (exige CUIT, condición, punto de venta y certificado del ambiente actual), y comprobantes pendientes y rechazados con **Reintentar**.
- Datos: migraciones `0012_arca_facturacion` y `0013_arca_facturacion_triggers`.
- Probado: 13 tests con un ARCA simulado (orden y numeración, desglose, TA reutilizado, corte antes y después de que ARCA autorice, rechazo, nota de crédito, anulada sin facturar, TA vigente del sistema viejo, fecha de ventas atrasadas, factura inmediata solo de la propia caja, pull por sede, reglas del panel) + migraciones + `shared/fiscal.ts` (desglose, tipo, QR). **No se llamó a ARCA real** (ni homologación): eso lo prueba el usuario desde el VPS.

**Fase 3b, factura en la caja (24/12, trabajo autónomo; versión a probar: 0.8.0; sin probar contra ARCA ni en una impresora real):**

- Las sedes que facturan lo saben por la sincronización (`sedes.facturacion_desde`, se activa en el panel). Cada venta de esas sedes, al imprimir: la caja sube la venta, le pide la factura al servidor (`POST /api/arca/facturar`) y espera hasta 12 s. Si llega autorizada, sale la **factura** (Factura B o C: emisor, "Cód. 006", número 00006-00001234, "A consumidor final", ítems, IVA contenido y otros impuestos nacionales indirectos (Ley 27.743), pagos, **CAE y vencimiento, QR de ARCA**). En homologación lleva "PRUEBA — SIN VALIDEZ FISCAL". El cajón se abre antes de esperar.
- **Sin internet o ARCA lento:** sale el ticket de siempre ("no válido como factura", con "La factura se entrega aparte") y la factura queda en una cola local. Cuando el servidor la autoriza, baja sola. Arriba aparece "N facturas por imprimir", y con el carrito vacío la caja pregunta **"¿Imprimir las N facturas que no salieron?"** (Enter imprime; Esc, más tarde: vuelve a preguntar en 10 minutos o si hay más; "No imprimirlas" las saca de la cola). Mientras esperan a ARCA, se muestra "N facturas esperando a ARCA".
- **Pantalla Facturas** (menú): las últimas 100 ventas de la caja con su factura (número, prueba, rechazada con el motivo, esperando), "Pedir ahora" y "Reimprimir" (auditado, como F10). F10 también reimprime la factura si la venta la tiene.
- Las notas de crédito ya están en el servidor, en la cola y en la impresión, pero **la caja todavía no anula ventas** (ver pregunta 4).
- Datos: migración local `0010_facturacion` (tabla `comprobantes`, espejo de solo lectura que baja por el pull de la sede; `impresiones_fiscales`, la cola local; `sedes.facturacion_desde`).
- Probado: diseño de la factura B, C y nota de crédito y bytes del QR (GS ( k); cola y estados en la caja; de punta a punta, la factura autorizada en el servidor baja a la caja que vendió (para imprimir) y a la otra (sin ofrecerla).

**Estado de las cajas en el panel (0.8.1, 24/12):** con cada sincronización, la caja informa lo que no pudo subir (cuántos cambios, cuántos rechazó el servidor y el último motivo) y los datos del servidor que no pudo aplicar. El panel lo muestra en rojo debajo de cada caja, en "Sedes y cajas", y desaparece cuando se resuelve. Migración del servidor `0014_estado_cola_caja`. Una caja anterior a la 0.8.1 no informa nada (se ve como antes).

**Reportes en el panel (24/12):** Panel → Reportes, con un rango de días de Argentina (hoy, 7 o 30 días, o fechas a elección) y filtro por sede. Muestra lo vendido, la cantidad de ventas, el ticket promedio y los descuentos. Lo desglosa por medio de pago (lo que cubrió cada medio, sin el vuelto), por sede y por día, y lista los 50 productos más vendidos. Las anuladas van aparte. Con `reportes.ver_costos` se ve un **margen estimado**: usa el costo actual del producto, porque la venta no guarda el costo del día.

**Productos y precios en el panel (24/12):**

- **Editar un producto:** Panel → Productos, clic en el nombre. Se editan el nombre, la categoría, el proveedor, el IVA, el costo, el margen (con margen, el precio sale del costo con el redondeo del comercio), el precio, el stock mínimo, si controla stock y si está activo. **Por sede:** si se vende, el precio propio y el stock mínimo propio. Los códigos y la unidad se siguen cambiando en la caja.
- **Actualizar precios** (dueño y admin; spec §6.2): sube o baja **por porcentaje o por monto** el precio de venta, o el costo (con margen, el precio lo sigue). Filtra por categoría, proveedor o nombre. **Destino:** el precio general, o el precio propio de las sedes que elijas. Con el general, los precios propios de sede **nunca se tocan solos**: se elige dejarlos, aplicarles el mismo cambio o quitarlos (vuelven al general). Primero muestra qué cambia; al confirmar queda en el historial de precios con un lote y un evento.
- Llegan a las cajas en la próxima sincronización (probado de punta a punta). Migración `0015_eventos_productos`.

**Usuarios en el panel (24/12):** Panel → Usuarios lista a todos con su rol, las sedes, si entra al panel (email) y si tiene PIN (nunca el hash). Desde ahí se **desactiva o reactiva** a alguien (cierra sus sesiones del panel; las cajas lo bloquean en la próxima sincronización) y se cambian **las sedes** de encargados y cajeros. Valen las mismas reglas que en la caja: solo un admin gestiona admins, nadie se desactiva a sí mismo y siempre queda un admin activo. Los usuarios nuevos y los PIN siguen en la caja (ver pregunta 8). Migración `0016_eventos_usuarios`.

**Exportación (Fase 4, 24/12):** Panel → Productos → "Exportar a Excel (CSV)" baja todo el catálogo con las mismas columnas que la importación (separador `;`, decimales con coma, se abre directo en Excel). Panel → Reportes → "Descargar CSV" baja el reporte que está en pantalla.

**Hardening del servidor (24/12):** encabezados de seguridad en todas las respuestas: CSP solo con el propio origen (en producción), HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy` y `Permissions-Policy`, y sin `X-Powered-By`. Verificado con `next start`: la página no carga nada externo, y el QR del MFA es `data:` (permitido). Revisado: la IP sale de `X-Real-IP`, que nginx pisa, y Next escucha solo en 127.0.0.1, así que no se puede falsear.

**Productos a revisar en el panel (24/12):** Panel → Productos tiene el filtro "Pendientes de revisión" (los que creó un encargado, con la marca "a revisar"). Al editarlo, el dueño o el admin ajusta sedes y precio y tilda "Marcar como revisado"; queda en el evento `producto_editado` con `revisado: true`. Las cajas reciben el cambio en el próximo pull.

**Stock en el panel (24/12):** Panel → Stock muestra el stock de cada producto en todas las sedes, una al lado de la otra. Lo calcula como la caja: la suma de los movimientos, contra el mínimo propio de la sede o el general. Arranca en "Solo faltantes" para armar el pedido, filtra por proveedor y nombre, y se descarga en CSV.

**Preguntas para el usuario (juntadas el 24/12, sin bloquear nada):**

1. **Importación de Campus:** 18 productos tienen precio $0 en el sistema viejo (PURE PAPA, ARROZ, etc.; parecen ingredientes): ¿se importan con un precio, se importan sin controlar stock o se dejan afuera? Los códigos `C1` y `C10` tienen letras: ¿qué código numérico les ponemos? ¿Están bien los renombres de los duplicados (CHOCLO, BOCADITO BONAFIDE)? Detalle en `revisar.txt`.
2. ✅ **CERRADA (24/12).** Diferencias en la recepción: ahora hay un aviso en la pantalla principal del panel (envíos recibidos con recibido ≠ enviado, con el detalle por producto).
3. ✅ **CERRADA (24/12).** Compras: se puede **anular** una compra desde el panel (cancela los envíos pendientes y revierte el stock recibido). **Editar = anular y recargar** (las compras son append-only).
4. ✅ **CERRADA (24/12).** Anular una venta en la caja (0.8.2): desde Facturas, "Anular" con motivo y PIN de encargado, solo ventas del turno abierto de esa caja; devuelve el stock y, si estaba facturada, pide la nota de crédito. Las de días anteriores quedan para una acción futura del panel.
5. **Ventas en vale:** hoy sale solo el vale para firmar. La venta igual se factura en el servidor (y se puede imprimir desde Facturas). ¿Querés que también salga la factura al hacer el vale, o al cobrarlo?
6. ✅ **CERRADA (24/12).** Factura A: **no**. En Campus siempre se factura a consumidor final; no hay Factura A ni se pide CUIT del cliente.
7. ✅ **CERRADA (24/12).** Consumidor final sin identificar: **sin control de tope** (decisión del usuario: no frenar la venta ni pedir datos por monto).
8. ✅ **CERRADA (24/12).** Crear usuarios y cambiar PIN desde el panel: **hecho** (decisión "con PIN, como la caja"). El PIN viaja por HTTPS y se hashea en el servidor con bcrypt (cost 10, compatible con la caja); baja a las cajas por sincronización.
9. **Mercado Pago QR** (Fase 4): necesita una cuenta de Mercado Pago del comercio y sus credenciales de producción (access token, user id y una "caja" o punto de venta de MP por sede). ¿Lo usan o lo van a usar? Si sí, ¿un QR fijo por caja (el cliente escanea y paga el monto que carga la caja) o el QR dinámico en pantalla? El token viviría solo en el servidor, como el certificado de ARCA.

**Rediseño del panel, estilo TailAdmin (24/12):** barra lateral con íconos (lucide), topbar con usuario y botón de modo claro/oscuro (se recuerda, sin parpadeo). Nueva paleta índigo sobre grises fríos, con `success`/`warning` y colores de gráfico. **Inicio** nuevo (dashboard): tarjetas de métricas (vendido, ventas, ticket promedio, faltantes) y gráficos con Recharts (ventas por día, por sede y por medio de pago, de los últimos 30 días). 'Sedes y cajas' pasó a `/sedes`; todas las páginas quedaron dentro del Shell nuevo. Falta ir puliendo tablas y formularios. Verificado el login en claro y oscuro.

**Anular venta en la caja (0.8.2, 24/12):** en la caja, Facturas → 'Anular' en una venta del turno abierto (sin vale). Pide motivo y PIN de encargado. Marca la venta `anulada`, devuelve el stock y audita (`venta_anulada`). El efectivo de esa venta deja de contar en el turno solo, así que se devuelve de la caja; tarjeta y transferencia, por fuera. Si la venta estaba facturada, al anular se pide la nota de crédito al servidor y se imprime (si hay conexión; si no, queda en la cola del servidor). Solo ventas del turno abierto de esa caja (decisión por defecto; las de días anteriores quedan para una acción futura del panel). Migraciones: servidor ` 0017_venta_anulada`, caja ` 0011_venta_anulada`. Cierra la pregunta 4.

**Checklist para probar la 0.8.2 en la app real (caja):**

- [ ] **Antes de empezar:** instalar el `.exe` 0.8.2 (o `pnpm dev:desktop`). Si es una PC con datos reales, copiar la base antes (`%APPDATA%\ar.kiosco.pos` en Windows; ver "Base local" en CLAUDE.md) y restaurarla al terminar.
- [ ] **Vender y anular (sin factura):** hacer una venta en efectivo en el turno abierto. En Facturas → "Anular", poner motivo y PIN de encargado. Verificar: la venta queda marcada **anulada**, el stock de esos productos **vuelve** (Stock o historial del producto), y el efectivo de esa venta **deja de contar** en el turno (Reportes → turno abierto).
- [ ] **Permiso:** con un **cajero** no tiene que aparecer "Anular" (o pedir autorización de encargado); con **encargado/dueño/admin**, sí.
- [ ] **Anular una venta facturada (requiere ARCA configurado):** vender en una sede que factura, anular, y verificar que se emite e imprime la **nota de crédito** (o queda en la cola del servidor si no hay conexión y baja sola al reconectar).
- [ ] **Solo turno abierto:** una venta de un turno ya cerrado **no** se puede anular desde la caja.
- [ ] **Sincronización:** con otra caja o el panel, confirmar que la anulación y el ajuste de stock se ven del otro lado. Si algo no sube, abrir **Sincronización** (menú, rol admin) y revisar el detalle del error.

**Hecho sin el usuario (noche del 24/12):** facturación en el servidor y en la caja (0.8.0), estado de las cajas (0.8.1), y en el panel: reportes, edición de productos y precios masivos, usuarios, stock por sede con faltantes, productos a revisar, exportación a CSV y encabezados de seguridad. Todo con tests y la CI en verde. **Lo que queda necesita respuestas (preguntas 1 a 9) o acciones del usuario (pasos de abajo).**

**CRUD completo del administrador online (24/12, noche; todo web, con tests y build en verde):**

- **Sedes y cajas:** editar una sede (nombre, código, domicilio), editar y eliminar cajas (eliminar bloqueado si tiene PC vinculada). Migración `0018`.
- **Datos fiscales por sede desde el panel:** Sedes y cajas → "Datos fiscales" (razón social, CUIT, condición IVA, inicio de actividades, punto de venta; permiso `arca.configurar`), con aviso cuando faltan. Antes solo se cargaban desde la app de la caja. Cierra el **punto fiscal** de la pregunta sobre configuración online.
- **Productos:** paginación del catálogo (páginas de 50, Anterior/Siguiente) y **alta manual** de un producto ("Nuevo producto": nombre, códigos, unidad, categoría, costo, precio). Migración `0021` (evento `producto_creado`).
- **Categorías y proveedores:** ABM (crear, renombrar, eliminar) en Productos → "Categorías y proveedores"; eliminar hace soft-delete y desvincula los productos. Antes solo se creaban al importar/comprar.
- **Stock:** ajuste manual de existencias por sede (click en la celda; fija el stock real con motivo; se registra como movimiento `ajuste` que baja a las cajas). Permiso `stock.gestionar`.
- **Compras:** **anular una compra** (cancela los envíos pendientes y revierte con ajustes negativos el stock ya recibido en cada sede; registro append-only `compras_anuladas`, migraciones `0019`+`0020`). **Editar una compra = anular y recargar** (las compras son append-only; decisión del usuario). **Cierra la pregunta 3.**
- **Aviso de diferencias en la recepción** en el dashboard del Inicio (envíos recibidos con recibido ≠ enviado, con el detalle). **Cierra la pregunta 2.**
- **Certificado ARCA:** `claveDeEnv()` ahora tira un error claro (503 "falta `ENCRYPTION_KEY`") en vez de un 500 opaco, para diagnosticar "no me deja importar certificados".
- **Login** estilo TailAdmin (sin accesos sociales ni registro).

**Migraciones del servidor probadas en Postgres local (24/12, macOS, Postgres de Homebrew en `localhost:5432`; no se tocó el VPS):**

- **Desde cero:** base nueva `kiosco_mig_scratch`, `pnpm db:migrate` aplicó las **22** migraciones (0000–0021) sin error; una segunda corrida quedó "al día" (idempotente). Resultado: 36 tablas, 67 triggers, 22 filas en `drizzle.__drizzle_migrations`.
- **Desde la 0006 con datos:** base `kiosco_mig_data` con 0000–0006 aplicadas, datos insertados (comercio, sede, caja, perfil, categoría, producto, movimiento de stock) y luego `pnpm db:migrate` aplicó 0007–0021 **encima de los datos** sin error; idempotente al repetir. Los datos sobrevivieron (comercios=1, productos=1, movimientos=1; 36 tablas, 22 migraciones). Ambas bases de prueba se borraron al terminar.
- También corren siempre en CI con PGlite (`apps/web/db/migrations.test.ts`).

**Administrador online, segunda tanda (24/12, tarde; todo web, con tests y build en verde):**

- **Crear usuarios y cambiar PIN desde el panel** (cierra la pregunta 8): alta de cualquier rol con su PIN de caja y reset de PIN de uno existente. El PIN viaja por HTTPS y se hashea en el servidor con bcrypt (cost 10, igual que la caja); baja a las cajas por `cambio_tx`. Mismas reglas que la caja (solo un admin gestiona admins, nombre único). Eventos `usuario_creado`/`usuario_pin_cambiado`, migración `0022`.
- **Reportes detallados:** filtro por **vendedor** y agrupación de la serie temporal por **hora/día/mes/año**, además de fecha y sede; nueva sección "Por vendedor"; todo también en el CSV.
- **Certificado ARCA: resuelto.** El usuario cargó el certificado de producción (CUIT 33-71441574-9, vence 11/8/2028). Para **activar** una sede todavía faltan sus datos fiscales (Sedes y cajas → Datos fiscales: CUIT, condición IVA, punto de venta por sede).

**Pendiente del administrador online:** nada bloqueante. Falta que el usuario cargue los datos fiscales por sede y active Campus/Medrano.

**Próximo paso exacto:**

0. **Facturación (0.8.0), cuando el usuario quiera probarla:** desplegar (todas las migraciones del repo, 0007 a 0022). En el panel → Facturación: el ambiente arranca en **homologación**. Para probar sin facturas reales hace falta un **certificado de homologación** (se genera en ARCA con WSASS para el CUIT; el de producción que ya existe no sirve ahí); cargarlo (.crt + .key), activar Campus y vender en la caja: tiene que salir la factura "PRUEBA" con CAE y QR. Después, el día del cambio: apagar el sistema viejo la noche anterior, cargar el certificado de producción, **Pasar a producción** y activar Campus. Revisar el QR con el celular (abre la página de ARCA).
1. **Usuario:** desplegar en el VPS (`./deploy/deploy.sh`, migraciones 0007 a 0022), importar el CSV de Campus en el panel y probar la **0.7.0** (incluye la 0.6.3) en Campus. De la 0.6.3 (arregla los errores `turnos_numero_key` y `movimiento_stock_venta_fk` de una PC que reemplaza a otra: el pull trae los últimos números de turno y venta de la caja, y los turnos y ventas que chocaron se renumeran solos y se reintentan) (la primera sede que usa el sistema; después Medrano): vender con vale y efectivo, **F3 = vale** (sale solo el vale, sin ticket), firmar el papel, cobrarlo en la otra PC, ver el Z.
2. **Probar S (0.7.0):** en el panel, una compra repartida a Campus (y un envío sin compra); en la caja, Envíos → recibir con una diferencia, Stock e historial (ajuste y merma), Productos → Faltantes; en la otra PC, que el stock baje y el envío no aparezca más.
   - **Decisiones del 24/12 (catálogo de Campus, sale del sistema anterior `STOCK.DBF`, 533 productos):** se permiten **códigos cortos de 1 a 3 dígitos** (costumbre del buffet: café chico = 6, Pepsi = 1); los códigos con símbolos se importan sin ellos si no chocan, y los que no se pueden limpiar quedan sin código y se listan para revisar; stock inicial 0 (el sistema anterior no lo lleva); el producto **PRUEBA** se importa y se usa para pruebas.
   - **Para la Fase 3:** Campus es **Responsable Inscripto** (constancia de ARCA del 24/12): **Factura B a consumidor final** con "IVA contenido" (Ley 27.743); punto de venta 6. Siempre consumidor final: **no se usa Factura A** (pregunta 6). El certificado vigente vence el 11/08/2028. **El sistema nuevo reemplaza al viejo, nunca conviven** (decisión del 24/12): se reutilizan ese certificado y el punto de venta 6; la numeración sigue desde el último comprobante autorizado en ARCA. Al pasar, la autorización de WSAA del sistema viejo puede seguir vigente hasta 12 h y ARCA no da otra para el mismo certificado mientras tanto: hacer el cambio con el sistema viejo apagado desde la noche anterior (o prever ese caso en la caja).
3. **Actualización automática: HECHA Y PROBADA (0.8.3 → 0.8.4, 25/12).** Funciona de punta a punta: la caja 0.8.2 vio y aplicó "Actualizar a 0.8.3". Config final del usuario: clave de firma generada, `TAURI_SIGNING_PRIVATE_KEY` + `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (secrets) y `KIOSCO_UPDATER_PUBKEY` (variable) en GitHub, y `ACTUALIZACIONES_GITHUB_TOKEN` en el `.env.local` del VPS. **Dos fixes que hicieron falta (25/12):** (a) el VPS no tiene ruta IPv6 → forzar IPv4 de salida (`apps/web/instrumentation.ts`, `setDefaultResultOrder('ipv4first')`); (b) el PAT fine-grained necesita **Contents: Read sobre `kiosco-pos`** o devuelve 404 silencioso (ver [[actualizaciones-pat-github]]). El Release hay que **publicarlo** (no dejarlo en draft): `gh release edit vX --draft=false --latest`. **Firma de código del `.exe` (SmartScreen):** pendiente de decidir (Azure Trusted Signing o un certificado OV; ambos pagos).
   - **QR de Mercado Pago fuera del cobro (0.8.3):** se quitó `qr_mp` de `MEDIOS_COBRO_VENTA` y de la tecla en el cobro (F2). No se implementa MP (decisión del usuario; cierra la pregunta 9).
   - **Versión visible en la app (0.8.4):** aparece `v0.8.x` en el header de la sesión y en el login (`getVersion()` del bundle).

**Pedidos del 25/12 (versión a probar: 0.8.5):**

- **Efectivo = comanda, sin ARCA:** una venta pagada 100% en efectivo ya no se factura: imprime una **comanda** (pedido no fiscal, sin CUIT/CAE/QR) y nunca llama a ARCA. Las ventas con al menos un pago no-efectivo (tarjeta, transferencia, vale) **sí** facturan como antes. Regla en los dos lados (`seFactura` en la caja y `crearComprobantesPendientes` en el servidor). **Para probar facturación contra ARCA hay que cobrar con tarjeta/transferencia, no en efectivo.**
- **Eliminar productos como admin:** Panel → Productos → editar → "Eliminar" (permiso `productos.eliminar`: admin y dueño). Borrado lógico que baja a las cajas en el próximo pull. Sirve para limpiar después de importar el catálogo "crudo".
- **Importar "igual":** el importador de CSV ahora acepta **precio 0** (ingredientes) y **descarta los códigos no numéricos** (p. ej. `C1`) importando el producto igual sin ese código (la vista previa avisa cuáles). Así entran los 533 de Campus sin trabarse; lo que sobre se borra como admin. Cierra en parte la pregunta 1.
- **Ticket de ejemplo:** `~/Downloads/kiosco-ticket-ejemplo.txt` (comanda + Factura B + ticket no fiscal) para ver cómo sale el papel.
- Firma de código del `.exe`: el usuario decidió **no hacerla** por ahora (SmartScreen seguirá avisando al instalar).

4. **Probar el encabezado del ticket** (cambio de la 0.3.3, ya incluido en la 0.5.0): con datos fiscales en la sede, el ticket y el Z llevan arriba, en grande, la **razón social de la sede** (sin repetirla abajo); sin datos fiscales, la del comercio. La condición frente al IVA sale de la sede (Monotributo o Responsable inscripto). Decisión del usuario del 21/12 (opción a).
5. **Usuario, al final del desarrollo** (decisión del 21/12): terminar los backups a Drive (`rclone config reconnect drive:` → `backup-db.sh` a mano → `crontab`).

## Estado anterior (19/12/2026, macOS + Ubuntu)

**Bloque 6 cerrado ✅ (OK del usuario con la 0.2.1, 18/11).** Después del OK: el stock mínimo que carga un encargado al crear un producto va **solo a su sede** (decisión 2b) y `caja.vincular` pasa a **admin y dueño**. `PROJECT_SPEC.md` §3.1 define la instalación en producción (F2.1).

**Prueba del bloque 6:** completa en Windows 11 con la app real (0.2.0), corregida en 0.2.1. La migración `20261123000000_multisede.sql` ya estaba aplicada en maxiKiosco (verificado con `migration list --remote`).

**Cómo se probó:** con `pnpm dev:desktop` y Playwright conectado por CDP a WebView2 (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`), sobre una base nueva. Antes se copió `%APPDATA%\ar.kiosco.pos` y al final se restauró tal como estaba. Resultado de cada punto del checklist:

- ✅ La base local migró de v1 a v6 al abrir, con copia en `backups\`.
- ✅ Asistente de 4 pasos; la cabecera muestra "Medrano · Caja 1".
- ✅ Sedes: código duplicado rechazado ("El código MED ya lo usa la sede Medrano"); el código se guarda en mayúsculas. Cajas con número único por sede.
- ✅ Usuarios: un cajero solo de Campus no aparece en el login de Medrano. El dueño necesita PIN de 6–8 dígitos (rechaza 4), no puede tocar al admin ("Solo un admin") ni asignar el rol Administrador, y no ve "Vincular esta PC".
- ✅ Productos: el precio propio de Medrano ($850, general $800) se usa en la caja. Deshabilitado en Medrano: la caja dice "está desactivado" y no aparece en las sugerencias.
- ✅ Tickets: `MED-C01-000001` y `CAM-C03-000001`, con la sede en el encabezado.
- ✅ Encargada:
  - Crea un producto sin costo, que se habilita solo en su sede y se vende en el momento.
  - No puede cambiar el precio general; sí el de su sede, en «Por sede».
  - Menú sin Sedes ni Usuarios. En Ajustes solo toca la impresora y el ancho.
- ✅ Dueño: "Pendientes de revisión 1 · sin costo". Al revisar (costo y habilitación en Campus) queda el evento `producto_revisado`.
- ✅ Revincular: con turno abierto lo bloquea ("Cerrá el turno abierto…"). Sin turno, revincula a Campus · Caja 3 (en el login aparece la cajera de Campus pero no la encargada de Medrano) y vuelve a Medrano. Queda el evento `caja_vinculada` con cajas de origen y destino.
- ✅ F9 en Campus: la autorización ofrece solo a admin y dueño, no a la encargada de Medrano. Queda `precio_modificado` con `autorizado_por`.
- ✅ "Buscar impresoras" lista las mismas impresoras que `Get-Printer`. No se imprimió nada, porque son impresoras reales de la oficina.

**Corregido en 0.2.1:**

- Debajo de "Stock mínimo general", la encargada veía "El **precio** de tu sede…": ahora dice "El mínimo de tu sede…".
- Los switches de «Por sede» se llamaban todos "Se vende": ahora son "Se vende en Campus", "Se vende en Medrano", etc. (accesibilidad).
- El listado de productos con filtros que dejaban la lista vacía decía "Todavía no hay productos." Ahora dice "Ningún producto con estos filtros" y aclara que «Activos» muestra solo lo que se vende en esta sede.
- El botón de cierre de los diálogos decía "Close" (texto para lectores de pantalla): ahora "Cerrar".
- Warning de Rust en Windows (`NoSoportado` sin construir) resuelto.

**Limitación encontrada:** en 0.2.x no hay cierre de turno (llega en el bloque 7). Una PC que abrió un turno **no se puede revincular** hasta entonces, y vas a ver el mensaje "Cerrá el turno abierto…" si probás revincular después de vender. En la prueba se cerró el turno directo en la base.

**Decidido (2b):** el stock mínimo que carga la encargada al crear queda solo como mínimo de su sede; el general queda en 0. En el formulario, para ella el campo se llama "Stock mínimo en tu sede".

**Ruido conocido (se deja así, decidido):** en desarrollo, React 19 avisa en consola "Encountered a script tag…". Viene de `next-themes` 0.4.6 y no aparece en producción.

**Próximo paso exacto:**

1. ✅ **Bloque 7 cerrado** (19/12): el usuario probó los pasos 1 a 10 de la lista en Ubuntu con la impresora real (0.3.1). Los opcionales no se probaron.
2. **Probar la 0.3.2** (datos fiscales por sede, ver abajo). La migración de Supabase ya está aplicada.
3. **Facturar desde la caja con el certificado del usuario** (pedido del 19/12): presentar el plan y esperar el OK. Depende del servidor (F2.1) y de la sincronización.
4. Con OK, **F2.1** (incluye la instalación de producción de `PROJECT_SPEC.md` §3.1: sin asistente, pantalla "Vincular esta PC" con email + MFA, "Reemplazar PC").

### Datos fiscales por sede (0.3.2, 19/12)

- **Decidido:** cada sede puede tener su razón social, CUIT, condición IVA, inicio de actividades y punto de venta de ARCA; sin CUIT propio usa los del comercio. Los editan dueño y admin (`sedes.gestionar`). Certificados: **opción A**, en el servidor, por CUIT, subidos desde el panel con aviso de vencimiento (spec §5 y §9).
- `shared`: `sedeSchema` con los datos fiscales (CUIT validado; razón social, CUIT y condición IVA van juntos) y `emisorDeSede`.
- SQLite `0007_sedes_fiscal` (recrea `sedes`; se corrigieron a mano el `INSERT` y el índice `lower(nombre)` que genera mal drizzle-kit) + test de Rust con datos. Supabase `20261219184547_sedes_fiscal`: ✅ aplicada en maxiKiosco por el usuario con `pnpm db:push` (19/12).
- Ticket: nombre del comercio, razón social, CUIT · condición IVA, inicio de actividades y la sede. El Z muestra razón social y CUIT.
- Pantalla Sedes: sección "Datos fiscales" y "Usar los del comercio".

### Prueba del certificado de ARCA (19/12, adelanto de la Fase 3)

- `apps/web/lib/server/arca/`: cliente propio de **WSAA** (TRA firmado como CMS con `node-forge`, `loginCms`) y de **WSFEv1** (`FEDummy`, `FECompUltimoAutorizado`, `FECAESolicitar` para Factura B/C a consumidor final con `CondicionIVAReceptorId`). 9 tests con XML de ejemplo; la firma CMS se verificó con `openssl cms -verify`.
- Los servidores de ARCA negocian una clave DH que OpenSSL 3 rechaza ("dh key too small"): las conexiones a ARCA usan `SECLEVEL=1` (solo esas). `FEDummy` responde OK en producción y en homologación.
- `pnpm arca:probar`: valida el certificado contra el CUIT y la clave, consulta `FEDummy`, se autentica (guarda el TA en `~/.cache/kiosco-pos`, modo 0600) y muestra el último número de Factura B y C. `--emitir [--tipo B|C]` pide un CAE de $1,21, **solo en homologación**.
- ✅ **Probado en producción** (19/12, Ubuntu) con el certificado propio del usuario, punto de venta 9: certificado y clave OK, `FEDummy` OK, autenticación WSAA OK, `FECompUltimoAutorizado` OK (sin Factura B ni C emitidas todavía). No se emitió nada.
- ✅ **Emisión real en producción** (19/12, con OK del usuario): el punto de venta 9 estaba dado de baja (error 10005), así que se usó el **6** (RECE monotributo activo, el mismo que usa `facturarARCA`). Se emitieron la **Factura C n.º 6-5** por $10 (CAE 86518850382992) y la **nota de crédito C n.º 6-2** que la anula (CAE 86518850419212, con `CbtesAsoc`). `arca:probar` ahora también lista los puntos de venta habilitados para web services (`FEParamGetPtosVenta`).
- **Pendiente de decisión:** dónde viven los certificados (uno por CUIT o sede, porque vencen): A, en el servidor, subidos desde el panel (recomendado); B, en una carpeta de cada PC.
- **Pedido del cliente, no aceptado:** que las ventas en efectivo no se facturen. Todas las ventas se facturan; la comanda se puede imprimir además.
- **Pendiente de OK:** datos fiscales por sede (opción A: la sede pisa al comercio; editan dueño y admin).

### Impresión por CUPS en Linux y macOS (0.3.1, 19/12)

- `impresora/cups.rs`: "Buscar impresoras" usa `lpstat -e` e imprime con `lp -o raw`, con los mismos bytes ESC/POS que el spooler de Windows.
- ✅ **Probado en Ubuntu 24.04** con la térmica real Hasar P-HAS-180 STD (por USB se identifica como Gprinter GP-L80180, ESC/POS, 80 mm): la prueba desde la terminal y la impresión desde la app funcionan.
- Configuración, una sola vez: `sudo lpinfo -v` muestra la URI `usb://…` y después `sudo lpadmin -p Termica -E -v '<uri>' -m raw`. El aviso "Raw queues are deprecated" se ignora.

### Bloque 7: turnos por empleado (en curso, versión a probar: 0.3.1)

**Decisiones (18/11):**

- **Arqueo ciego para todos:** se declara sin ver el calculado. Antes de confirmar se puede recontar; una vez confirmado y mostradas las diferencias, **el arqueo no se edita más**.
- Efectivo obligatorio en el arqueo; los demás medios son opcionales (si no se declaran, se toman iguales al calculado y quedan con `contado = false`).
- Ingresos de efectivo libres, con motivo obligatorio. Los retiros del cajero piden PIN de encargado (`retiro_autorizado`). **No se puede retirar más que el efectivo calculado.**
- Reportes y Z diario en la caja: encargado, dueño y admin (`reportes.ver`). El cajero solo ve el Z de su turno.
- Un turno ajeno abierto **solo bloquea la pantalla de venta**; las demás se pueden usar.
- **No se puede cerrar un turno (normal ni forzado) con un carrito con ítems:** primero cobrar o cancelar (`venta_cancelada`).
- **Turno ajeno de otro día:** la pantalla "Turno de X abierto…" lo destaca ("abierto ayer 17:00"), con `antiguedadTurno()` de `shared`.
- `sesiones_caja` pasa a llamarse `turnos` ahora (Supabase todavía no tiene la tabla; nada se sincronizó).

**Hecho:**

1. ✅ **Migración local `0006_turnos`** (`149bf85`):
   - `sesiones_caja` → `turnos` (`perfil_id` = dueño, `abierto_en`/`cerrado_en`, estado `abierto`/`cerrado`).
   - Columnas nuevas: `monto_sugerido`, `diferencia_apertura` y su motivo, `cierre_forzado`, `autorizado_cierre_por`, `efectivo_dejado`.
   - `sesion_id` → `turno_id` en ventas, arqueos y movimientos de caja; `arqueos_caja.contado`; movimiento `retiro_cierre`.
   - Reescribe el outbox pendiente.
   - Estructuralmente idéntica a `schema.ts` (67 objetos) y drizzle-kit no ve cambios.
   - Test de Rust v6 → v7 con datos.
   - Supabase `20261124000000_eventos_turnos` (eventos `turno_cierre_forzado`, `retiro_autorizado`), aplicada en maxiKiosco.
2. ✅ **Reglas en `shared/turnos.ts`** (`a23f38b`): `efectivoCalculado`, `calculadoPorMedio`, `resolverArqueo` (arqueo ciego), `validarRetiro`, `validarEfectivoDejado`, `montoRetiroCierre`, `diferenciaApertura`, `antiguedadTurno`. 13 tests.

3. ✅ **Repositorio** `turnos.ts` (`01e7af5`): apertura con sugerido, solo el dueño vende y mueve efectivo, retiros (PIN del cajero, tope del efectivo), cierre normal y forzado (carrito vacío, arqueo ciego, `retiro_cierre`), resúmenes, reportes y Z diario. 10 tests.
4. ✅ **Impresión** (`d702af8`): Z del turno, Z diario y comprobante de retiro/ingreso (`impresion/z.ts`), con vista previa. 7 tests.
5. ✅ **UI** (`b8c384e`): apertura con sugerido y diferencia; pantalla "Turno de X abierto" con aviso "De otro día"; F7 retiros/ingresos; "Cerrar turno" con arqueo ciego y confirmación; página **Reportes** (turnos, controles, detalle con Z y eventos, Z diario).
6. ✅ **Prueba de punta a punta en Windows 11** (Playwright por CDP sobre la app real, con la base respaldada y restaurada al final). Encontró 2 bugs, corregidos en `83536d6` y reprobados:
   - el resultado del cierre se desmontaba al refrescar el turno (ahora se refresca al tocar "Terminar");
   - el monto sugerido no se precargaba por un valor viejo en caché.
     Pasó todo: apertura sin sugerido, venta, ingreso, retiro excesivo bloqueado después del PIN, retiro con PIN, cierre bloqueado con carrito, arqueo ciego (calculado oculto, efectivo obligatorio, confirmación, diferencia −$100), "Terminar" al login, apertura con sugerido $500 y diferencia −$50 con motivo, turno ajeno de hoy, cierre forzado por cajera con PIN, turno "de otro día" destacado ("abierto ayer 17:00"), cierre forzado por admin, Reportes (3 turnos, diferencias, forzados, ítems quitados), detalle con Z y eventos, Z diario. **Autobloqueo confirmado:** con 1 min bloquea a los 60 s exactos (pendiente del bloque 2, cerrado).
7. ✅ **Versión 0.3.0.**

### Bloque 7: lista de prueba (0.3.0)

Con `pnpm dev:desktop` o el `.exe` del workflow "Desktop (.exe)". Necesitás un cajero, un encargado y un producto.

1. **Apertura:** como cajero, el primer turno de la caja pide el efectivo sin sugerencia. Abrí con $1.000.
2. **Venta y F7:** vendé algo en efectivo. `F7` → Ingreso (o tecla `I`) de $500 con motivo: no pide PIN. `F7` → Retiro de un monto mayor al efectivo: pide PIN de encargado y después lo rechaza ("No podés retirar más…"). Retiro válido con PIN: queda registrado; si hay impresora, sale el comprobante con firma y se abre el cajón.
3. **Cierre con venta en curso:** escaneá un producto y tocá "Cerrar turno": no deja ("cobrala o cancelala").
4. **Cierre:** cancelá la venta (Esc) y tocá "Cerrar turno":
   - no muestra lo calculado; el efectivo es obligatorio; los otros medios son opcionales;
   - "Queda en caja" y "Se retira al cierre" se ven mientras escribís; podés recontar;
   - al confirmar avisa que no se puede modificar; después muestra calculado, declarado y diferencias, imprime el Z (o "Ver Z") y "Terminar" vuelve al login.
5. **Apertura siguiente:** como encargado, el efectivo viene precargado con lo que quedó. Cambialo: muestra la diferencia y pide un motivo opcional.
6. **Turno ajeno:** bloqueá (Ctrl+L) y entrá como cajero: "Turno de X abierto…" bloquea solo la venta (el resto del menú anda). "Cerrar el turno de X" pide PIN de encargado y hace el cierre forzado; queda marcado como forzado.
7. **Turno de otro día:** dejá un turno abierto hasta el día siguiente (o cambiá la hora de la PC): la pantalla lo destaca con "De otro día" y "abierto ayer HH:MM".
8. **Reportes** (encargado, dueño o admin): turnos por fecha y empleado con diferencias de arqueo y apertura, ítems quitados, canceladas, descuentos, precios y cajón; tocá un turno para ver su Z y sus eventos (con quién autorizó); "Ver Z diario" / "Imprimir".
9. **Autobloqueo:** en Ajustes poné 1 minuto y no toques nada: vuelve al login.
10. **Revincular** (admin o dueño): ahora que se pueden cerrar turnos, con el turno cerrado "Vincular esta PC" funciona.

**Notas:**

- Los reportes muestran solo los turnos de esta PC; el consolidado de la sede llega con el panel web (F2.3).
- Una base que ya tenía turnos de la 0.2.x migra sola al abrir (backup en `backups\`); esos turnos quedan sin monto sugerido.

## Estado anterior (17/11/2026, Ubuntu)

**Bloque 5 de la Fase 1 cerrado ✅** (17/11): probado en Ubuntu (Ajustes, vista previa, F10) y en Windows 10 con el `.exe` 0.1.0 (instala, WebView2 OK, asistente OK). Migración `20261122000000` aplicada en maxiKiosco por el usuario. **Pendiente:** la impresión real en la térmica, cuando esté disponible.

**Cambio de alcance aprobado (17/11): multi-sede + turnos por empleado + acceso remoto.** `PROJECT_SPEC.md` actualizado (modelo comercio → sedes → cajas, rol dueño, matriz de permisos, turnos, panel web con MFA, usuario técnico por caja). Nuevo orden de bloques abajo.

**Próximo paso exacto:**

1. **Bloque 6 (multi-sede local y roles): implementado, en `main`; falta la prueba manual con la versión 0.2.0.**
   - **Aplicar en maxiKiosco** `20261123000000_multisede.sql` con `pnpm db:push --password` (probada en PGlite con datos previos y desde cero; la caja demo existente pasa a "Sede 1").
   - **Probar en la app** (`pnpm dev:desktop`; al abrir aplica la migración local `0005` con backup y tu base pasa a "Sede 1 · Caja 1"):
     - Cabecera "Sede 1 · Caja 1"; ventas, F10 y tickets con número `S01-C01-…`.
     - Sedes y cajas: crear una sede (ej. Campus, CAM) con cajas; editar; "Vincular esta PC" a otra caja (pide cerrar sesión) y volver.
     - Usuarios: crear un dueño (PIN 6–8) y un cajero solo de Campus; el cajero no aparece en el login de Sede 1. Como dueño: no puede tocar admins.
     - Productos: precio propio en una sede (el listado muestra "propio · general $X"); deshabilitar en una sede ("no se vende en esta sede" y en la caja da "desactivado").
     - Como encargado: crear un producto (sin costo, habilitado solo en su sede, se vende al instante), intentar cambiar el precio general (bloqueado), editar el precio de su sede en "Por sede". Como dueño: "Pendientes de revisión" muestra "sin costo"; revisar.
     - Ajustes como encargado: solo impresora y ancho.
2. **Siguiente bloque: 7 — turnos por empleado** (presentar el plan detallado).
3. Cada build a probar sube la versión con `pnpm version:desktop` (el bloque 6 es la 0.2.0).
4. Sigue sin confirmar el autobloqueo a los 10 min sin actividad (bloque 2).

### Bloque 6: qué quedó hecho

- **`shared`:** rol dueño, matriz completa de permisos (testeada rol × permiso), `accedeASede`, reglas de usuarios por sede, `sedeSchema`/`cajaSchema`, `numeroTicket`.
- **Migración local `0005_multisede`:** escrita a mano a partir del DDL de drizzle-kit (estructura idéntica a `schema.ts`, verificada); test de Rust v4 → v5 con datos.
- **Repositorios:** actor con caja y sede (permiso con alcance por sede), asistente con sede/caja/vinculación, login por sede, usuarios con sedes, sedes y cajas + revincular, `producto_sede`, reglas del encargado y revisión, ventas/turnos/ticket/ajustes por clave. 9 tests multi-sede.
- **UI:** cabecera "Sede · Caja", asistente de 4 pasos, Sedes y cajas, usuarios con sedes y rol Dueño, tarjeta "Por sede", aviso y página de pendientes de revisión ("sin costo"), ajustes por permiso.
- **Supabase:** migración `20261123000000_multisede.sql` + seed (sede Medrano) + `db:seed:clean`; probadas en PGlite. **La prueba encontró un bug antes de aplicarla:** el backfill de `eventos_seguridad` chocaba con su trigger append-only (en Supabase el `db push` habría fallado); se desactiva el trigger solo para ese `UPDATE`.
- **Reportes de margen (futuro):** marcar o excluir con aviso los productos sin costo (creados por encargados, no revisados). Anotado en `PROJECT_SPEC.md` §6.5.

### Bloque 6: decisiones (17/11)

- Sin fila en `producto_sede` = habilitado con los valores generales.
- Ticket `CAM-C03-000123`; el asistente pide el código de sede.
- El ancho del papel va con "elegir impresora" (admin, dueño, encargado).
- Revincular local ya, con las reglas que tendrá online (sin turno abierto, carrito vacío).
- **Encargado y catálogo:** crea productos y edita datos descriptivos; precio, habilitación o stock mínimo que edite se guardan siempre como valores propios de su sede. Precio general, costo y margen: solo dueño y admin. El costo es único del comercio.
- **Producto creado por un encargado:** habilitado solo en su sede (precio como general y como propio de su sede; filas "deshabilitado" en las demás), puede cargar stock inicial y venderlo; queda pendiente de revisión hasta que dueño/admin lo revise (evento `producto_revisado`).
- **Stock (para el bloque S):** sin depósito central; compras con reparto entre sedes, envíos pendiente → recibido, recepción en la caja. Detalle en `PROJECT_SPEC.md` §6.3; permisos `compras.gestionar`, `envios.gestionar`, `envios.recibir` ya en `shared`.
- **Rama:** el trabajo grande va en `feat/multisede`; merge a `main` cuando esté en verde.

### ⛔ Bloqueantes para producción

- **Stock: compras / ingreso de mercadería, ajustes y mermas.** Sin esto no se puede operar el kiosco real. Quedó planificado **después de F2.2 (sync)**; no se sale a producción sin él.
- **Impresión real en la térmica** sin probar (bloque 5): hay que validarla con el equipo del cliente.

### Cambio de alcance: decisiones (17/11)

- **Modelo:** comercio → sedes → cajas; nombre y número de caja únicos por sede; una PC = una caja, vinculada por el admin (Fase 1 local; Fase 2 contra Supabase), con revinculación.
- **Renombre `terminal` → `caja`** en código, bases y UI, ahora (bloque 6).
- **Roles:** admin (técnico), dueño (`duenio`), encargado y cajero (estos dos limitados a `perfil_sedes`). Matriz en `PROJECT_SPEC.md` §4. Elegir la impresora de la lista e imprimir prueba: admin, dueño y encargado; página de códigos, cajón y balanza: solo admin.
- **Cajas en la Fase 2:** usuario técnico de Supabase Auth por caja (rol `caja`): solo `SELECT` de lo de su sede, sin escrituras directas (push por la API), refresh token en el almacén seguro del SO (crate `keyring`), sin exigencia de `aal2`, revocable al revincular o desde el panel.
- **Precios masivos:** destino "precio general" o "sedes X e Y"; nunca se pisa en silencio un precio propio de sede.
- **Importación CSV:** en el panel web (F2.4).
- **Panel web:** solo dueño y admin, con MFA TOTP obligatorio. Encargado sin acceso por ahora.
- **Turnos por empleado** reemplazan el bloque 7 viejo e incluyen el reporte del bloque 8 viejo.
- **Stock** después de F2.2 (bloqueante para producción).

### Bloque 5: decisiones

- **Impresión:** solo Windows RAW (spooler). En Linux/macOS un stub con error claro y la UI ofrece la vista previa del ticket. **Mejora futura:** CUPS en modo raw (`lp -o raw`) para probar con una térmica en Ubuntu/macOS.
- **Cuándo imprimir:** configurable, "siempre" (default) o "preguntar".
- **Ajustes (solo admin):** impresora, caja (tope de descuento, stock negativo, autobloqueo, redondeo) y balanza. Cada cambio queda en `eventos_seguridad` con valor anterior y nuevo.
- **Cajón:** opción apagada por defecto; abre al cobrar con efectivo. La apertura manual sin venta pide PIN de encargado y queda como `cajon_abierto_manual`.
- **Sin logo** en la Fase 1.
- **Instalador:** WebView2 con `embedBootstrapper` silencioso (si falta, lo instala; necesita internet solo en ese caso). Alternativa para instalar sin conexión: `offlineInstaller` (~130 MB más en el instalador y en cada actualización). Probar el `.exe` en Windows 10.
- **CI:** `cancel-in-progress: true` se mantiene (los builds cancelados por un push más nuevo no son fallas).

### Bloque 4: qué quedó hecho

- **`shared`:** `venta.ts` (carrito inmutable, totales, descuento y tope, `resolverPagos`, `evaluarStock`, `parseMultiplicador`) y `balanza.ts` (`leerEtiquetaBalanza`, `cantidadDesdePrecio`, `candidatosPlu`).
- **Repositorios:** `turnos.ts` (`abrirTurno`, `turnoAbierto`) y `ventas.ts` (`buscarParaVenta`, `sugerenciasCaja`, `registrarVenta`, `registrarItemQuitado`, `registrarVentaCancelada`, `guardarCarrito`, `auditarCarritoHuerfano`, `descartarCarritoRecuperable`, `pendientesSync`). Venta, ítems, pagos, stock, eventos y outbox en un solo batch; el snapshot del carrito va en la misma cola (`enSerie`) que la venta, así una escritura atrasada nunca resucita un carrito ya cobrado.
- **Migración local `0003_carrito_actual`** (una fila por terminal, no se sincroniza) y `config.balanza` (desactivada por defecto; sin UI de ajustes todavía: se configura por base de datos hasta que haya pantalla de Ajustes).
- **UI:** `features/caja/` (pantalla de venta, cobro, diálogos de cantidad/peso/precio/descuento, apertura de turno, recuperación del carrito) y `CierreVentana` (`onCloseRequested` + permiso `core:window:allow-destroy`).
- **No incluye:** impresión (bloque 5), retiros y cierre Z (bloque 7), CUIT/DNI del cliente (Fase 3), pantalla de Ajustes (tope de descuento, stock negativo, balanza, redondeo).

### Bloque 4: decisiones

- **Turno:** apertura mínima en este bloque (cualquier rol), con usuario y monto inicial. Retiros y cierre Z en el bloque 7.
- **Mismo producto escaneado otra vez:** suma a la línea existente; los productos por kg van siempre en línea nueva.
- **Descuento (`F6`):** solo sobre el total, en % o $, con tope en % (`config.descuento_tope_bps`).
- **Carrito al bloquear:** se conserva si vuelve el mismo usuario; si entra otro, `venta_cancelada` con motivo "cambio de usuario".
- **Cierre de la app con carrito (antifraude):** snapshot JSON del carrito en SQLite en cada cambio; al iniciar, si hay snapshot, `venta_cancelada` con motivo "cierre inesperado" (usuario, ítems, total) y se ofrece recuperarlo; confirmación al cerrar la ventana (`onCloseRequested`) si hay ítems.
- **Balanza:** EAN-13 con prefijos 20–29, formato configurable, desactivado por defecto.

### Bloque 3: qué quedó hecho

- **`shared`:** `productoSchema`, `categoriaSchema`, `proveedorSchema`, `validarCodigoBarras` (4–14 dígitos) y `gtinValido` (aviso, no bloquea); `usuarioAltaSchema`, `pinResetSchema`, `validarCambioUsuario`, `cambioRolRequierePin`; `parsePesos` / `parsePorcentaje` (formato argentino).
- **Eventos nuevos:** `usuario_alta`, `usuario_rol_cambiado`, `usuario_desactivado`, `usuario_reactivado`, `pin_reseteado` (`perfil_id` = quien hizo el cambio; `detalle.usuario_id` = el afectado). Migración local `0002_eventos_usuarios` y de Supabase `20261121000000_eventos_usuarios.sql`.
- **Repositorios** (`usuarios.ts`, `catalogo.ts`, `productos.ts`): cada escritura con outbox en el mismo batch; el permiso se verifica contra la base (`exigirPermiso`), no contra la sesión en memoria.
  - Usuarios: solo admin; no se puede desactivar a sí mismo ni quitar el último admin; un rol con PIN mínimo más largo exige PIN nuevo; serializados con `enSerie`.
  - Categorías/proveedores: nombre único sin distinguir mayúsculas; borrado lógico bloqueado si hay productos que los usan.
  - Productos: códigos únicos (el error nombra al producto que lo usa), códigos quitados con borrado lógico, `historial_precios` en el alta y cuando cambia precio o costo, stock inicial como `ajuste` con motivo "stock inicial". No se borran: se desactivan.
- **UI:** menú lateral según `can()` (el cajero solo ve Caja) y rutas protegidas con `ConPermiso`; páginas de Usuarios, Categorías, Proveedores, Productos (buscador que acepta el lector, filtros, paginado de 50) y formulario de producto (costo ↔ margen ↔ precio con el redondeo de `config`, códigos con Enter del lector, aviso de dígito verificador, `Esc` vuelve al listado).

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

**Estado al pasar a la notebook Ubuntu (18/11, tarde):** todo commiteado y pusheado en `main` (`3299706`, versión **0.3.0**), CI y `Desktop (.exe)` en verde, sin trabajo a medias. Bloque 7 implementado y probado de punta a punta en Windows; falta la prueba manual del usuario y su OK. Siguiente: plan de la F2.1.

**En Ubuntu, tené en cuenta:**

- La impresión RAW es solo de Windows: en Ubuntu, "Imprimir Z", el comprobante de retiro y el ticket muestran el error con "Ver ticket" (vista previa). Para la lista de prueba del bloque 7 alcanza con la vista previa.
- La prueba E2E por CDP descripta en `CLAUDE.md` es para WebView2 (Windows). En Linux la app usa WebKitGTK, que no expone CDP: ahí la prueba es manual.
- Si en esa notebook ya había una base de la 0.2.x, al abrir migra sola a la v7 (turnos) con copia en `~/.local/share/ar.kiosco.pos/backups/`.

- [ ] Requisitos: Git, Node ≥ 22, pnpm (`corepack enable`), Rust stable (`rustup`).
  - **Windows:** Visual Studio Build Tools con "Desarrollo para el escritorio con C++" (lo necesita Rust/Tauri). WebView2 ya viene con Windows 11.
  - **Ubuntu:** dependencias de Tauri: `libwebkit2gtk-4.1-dev`, `build-essential`, `libssl-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`.
- [ ] `git pull` (o clonar `salvador-castro/kiosco-pos`) y `pnpm install`.
- [ ] Recrear los `.env.local` (no están en el repo): `apps/web/.env.local` (URL, publishable y secret key de maxiKiosco), `apps/desktop/.env.local` y, en la raíz, `.env.local` con `SUPABASE_DB_URL` si se va a usar `db:seed:clean`. Modelo: `.env.example`.
- [ ] `pnpm exec supabase login` y `pnpm db:link --project-ref kxaygskhpuykrtysklim`. `supabase/.temp` no se versiona.
  - Para migraciones: `pnpm db:push --password` (o la variable `SUPABASE_DB_PASSWORD`). Dentro de Claude Code, si el CLI falla con `EADDRINUSE`, quitar `BUN_INSPECT` del entorno (Linux/macOS: `env -u BUN_INSPECT …`; PowerShell: `Remove-Item Env:BUN_INSPECT`).
- [ ] Verificar: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`, y `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml`.
- [ ] `pnpm dev:desktop` abre la app. Al iniciar aplica las migraciones locales pendientes con backup. Base local:
  - Windows: `%APPDATA%\ar.kiosco.pos\kiosco.db` (backups en `backups\` al lado). Si esa PC tiene una base vieja, migra sola y queda en "Sede 1 · Caja 1".
  - macOS: `~/Library/Application Support/ar.kiosco.pos/`. Linux: `~/.local/share/ar.kiosco.pos/`.
- El `.exe` se buildea en Windows (`pnpm build:exe`) o en la CI (`Desktop (.exe)`, artefacto del workflow).
- Al abrir Claude Code en la otra PC: leer `CLAUDE.md`, este archivo y `PROJECT_SPEC.md` (las reglas del proyecto viven en el repo, no en la memoria local de Claude).

### Pendientes del usuario

- [ ] Completar `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` en `apps/desktop/.env.local` (hacen falta recién en la Fase 2).
- [ ] Averiguar el modelo y la conexión de la impresora del cliente (USB con driver, COM o red).

## Fase 1 — MVP local 🚧

Plan original aprobado el 18/11/2026; reordenado el 17/11 por el cambio de alcance multi-sede. Las decisiones están en `PROJECT_SPEC.md`.

| #   | Bloque                                                                          | Estado                                  |
| --- | ------------------------------------------------------------------------------- | --------------------------------------- |
| 1   | Capa SQLite (rusqlite + Drizzle, migraciones al iniciar con backup)             | ✅                                      |
| 2   | Login por PIN offline + asistente de primer arranque                            | ✅                                      |
| 3   | ABM productos / categorías / proveedores + usuarios                             | ✅                                      |
| 4   | Pantalla de caja + cobro (+ EAN-13 de balanza, opcional y apagado)              | ✅                                      |
| 5   | Ticket ESC/POS (Windows RAW; COM y red después)                                 | ✅ (falta probar con la térmica)        |
| 6   | Multi-sede local y roles (sedes, cajas, `perfil_sedes`, `producto_sede`, dueño) | ✅ (0.2.1)                              |
| 7   | Turnos por empleado (traspaso, retiros, arqueo, cierre forzado, Z, reportes)    | 🧪 probado E2E (0.3.0), falta tu prueba |

**Después de la Fase 1 (orden para llegar cuanto antes a sync + panel web):**

| #    | Bloque                                                                                      | Estado                      |
| ---- | ------------------------------------------------------------------------------------------- | --------------------------- |
| F2.1 | Servidor propio: esquema Postgres + despliegue (a), login panel + MFA (b), vincular PC (c)  | ✅                          |
| F2.2 | Sync: push del outbox por la API, pull periódico por la API, stock consolidado por sede     | ✅ (0.5.0 probada, 21/12)   |
| S    | **Stock por sede: compras, ajustes, mermas, faltantes** (⛔ bloqueante para producción)     | Pendiente (después de F2.2) |
| F2.3 | Panel web (lectura): login + MFA, estado de cajas y turnos, reportes, auditoría             | Pendiente                   |
| F2.4 | Panel web (gestión): precios por sede y masivos, catálogo, importación CSV, usuarios, sedes | Pendiente                   |
| F3   | ARCA con punto de venta por sede                                                            | Pendiente                   |

Los bloques viejos 6 (stock), 7 (turnos), 8 (reporte de ítems quitados y ventas canceladas) y 9 (importación CSV) quedaron absorbidos en esta tabla: stock en S, turnos y reporte en el 7 nuevo, CSV en F2.4.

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

## Migraciones de Supabase aplicadas en maxiKiosco (histórico: Supabase se dejó el 21/12/2026)

| Migración                                      | Contenido                                         |
| ---------------------------------------------- | ------------------------------------------------- |
| `20261117000000_nucleo.sql`                    | comercios, terminales, perfiles, helpers, RLS     |
| `20261118000000_eventos_seguridad.sql`         | eventos de seguridad append-only                  |
| `20261118100000_grants_api.sql`                | grants explícitos para service_role/authenticated |
| `20261119000000_eventos_auditoria_caja.sql`    | tipos de auditoría de caja + `autorizado_por`     |
| `20261120000000_comercio_fiscal_opcional.sql`  | CUIT y condición IVA opcionales                   |
| `20261121000000_eventos_usuarios.sql`          | eventos de gestión de usuarios                    |
| `20261122000000_eventos_ajustes_impresion.sql` | ajustes, cajón manual, reimpresión                |
| `20261123000000_multisede.sql`                 | sedes, perfil_sedes, cajas, dueño                 |

## Decisiones tomadas

| Tema                | Decisión                                                                                                                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| React / Tailwind    | React 19 + Tailwind v4 en todo el monorepo                                                                                                                                               |
| Importes            | Centavos enteros en todas las capas; los decimales solo en los requests a ARCA                                                                                                           |
| Cantidades          | Milésimas enteras; `subtotal = round(cantidad × precio / 1000)`; productos por `unidad` o `kg`                                                                                           |
| Porcentajes         | Puntos básicos (1% = 100)                                                                                                                                                                |
| TypeScript / ESLint | TS 6.0 y ESLint 9 (typescript-eslint y eslint-config-next aún no soportan TS 7 / ESLint 10)                                                                                              |
| SQLite local        | rusqlite propio (una conexión, `db_batch` transaccional) en lugar de tauri-plugin-sql                                                                                                    |
| Backend (21/12)     | Postgres + API propia en el VPS del usuario; sin Supabase. Solo la API accede a la base, que filtra por `comercio_id` vía `apiRoute()`                                                   |
| Base de desarrollo  | Postgres local (`kiosco_dev`); producción en el VPS (`kiosco.salvacastro.com.ar`, provisorio). Backups a Google Drive                                                                    |
| Login Fase 1        | PIN local para todos los roles; asistente de primer arranque. Login propio del panel (argon2id + TOTP) en Fase 2                                                                         |
| PIN                 | Admin/encargado 6–8 dígitos, cajero 4–6; sin repetidos ni secuencias                                                                                                                     |
| Bloqueo de PIN      | Por caja, 5 intentos, backoff exponencial de 5 a 60 min                                                                                                                                  |
| Caja                | F8 libre antes de cobrar; F6 (sobre el tope) y F9 piden PIN de encargado; todo queda auditado                                                                                            |
| Stock negativo      | Configurable: permitir / avisar (default) / bloquear                                                                                                                                     |
| Impresora           | Windows RAW en la Fase 1; COM y red cuando se confirme el modelo                                                                                                                         |
| Datos fiscales      | El asistente no pide CUIT ni condición frente al IVA (varía según el cliente). Los configura el admin junto con ARCA en la Fase 3, que debe contemplar más condiciones (exento, etc.)    |
| Usuarios            | ABM en el bloque 3 (solo admin). Nadie se desactiva a sí mismo ni se puede quitar el último admin. Altas, cambios de rol, bajas y reseteos de PIN quedan en `eventos_seguridad`          |
| Multi-sede          | Comercio → sedes → cajas; una PC = una caja vinculada por el admin; `perfil_sedes`, `producto_sede` (precio y stock mínimo propios), stock por sede. Ver "Cambio de alcance: decisiones" |
| Roles               | admin, dueño (`duenio`), encargado, cajero. Matriz en `PROJECT_SPEC.md` §4                                                                                                               |
| Panel web           | Solo dueño y admin, MFA TOTP obligatorio; cajas con token de dispositivo (`dispositivos_caja`)                                                                                           |
| Stock inicial       | Opcional al crear el producto: movimiento `ajuste` con motivo "stock inicial"                                                                                                            |
| Balanza             | Sin confirmar si el cliente usa etiquetas. El bloque 4 trae soporte de EAN-13 de balanza (prefijos 20–29, peso o precio embebido) configurable y desactivado por defecto                 |
| Importación         | CSV de productos en el panel web (F2.4), con previsualización y errores por fila. Export y Excel en la Fase 4                                                                            |
