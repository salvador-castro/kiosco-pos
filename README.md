# Kiosco POS

Punto de venta offline-first para kioscos en Argentina: app de escritorio para Windows (Tauri 2), y API, panel admin y base central (Next.js + Postgres) en un VPS propio. La especificación completa y las fases están en [`PROJECT_SPEC.md`](./PROJECT_SPEC.md).

```
apps/desktop      Tauri 2 + React 19 + Vite + Tailwind v4 + shadcn (caja)
apps/web          Next.js 16 (API /api/* + panel admin) + esquema Postgres (Drizzle)
packages/shared   permisos, importes en centavos, UUID v7 (Vitest)
deploy/           nginx, pm2, deploy y backup del VPS
```

## Requisitos (Windows 11)

- Node 22+ y pnpm (`corepack enable` o `npm i -g pnpm`)
- Rust con toolchain MSVC: `winget install --id Rustlang.Rustup -e`, luego `rustup default stable-msvc`
- Visual Studio (o Build Tools) con **Desktop development with C++**
- WebView2 (ya viene con Windows 11)

Para la API en desarrollo: Postgres 16 o más nuevo local (Ubuntu: `sudo apt install postgresql`; macOS: `brew install postgresql@17`).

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
| `pnpm db:migrate`                            | Aplica las migraciones del servidor a `DATABASE_URL`        |
| `pnpm admin:crear`                           | Crea un comercio y su primer admin (pregunta los datos)     |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` | Chequeos de todo el monorepo (Turborepo)                    |
| `pnpm format`                                | Prettier                                                    |

> La primera compilación de Rust tarda unos 5 minutos. Las siguientes son incrementales.

## Base del servidor (Postgres, `apps/web`)

Solo la API se conecta a la base (no hay RLS ni acceso directo de las cajas): cada query filtra por el `comercio_id` de la sesión.

- **Esquema:** `apps/web/lib/server/db/schema.ts` (Drizzle) es la fuente de verdad. Los enums salen de `@kiosco/shared`.
- **Migraciones:** `pnpm db:generate --name <nombre>` genera `apps/web/db/migrations/NNNN_<nombre>.sql`; `pnpm db:migrate` aplica las pendientes a `DATABASE_URL` (de `apps/web/.env.local`). Los triggers van en migraciones custom (`pnpm --filter @kiosco/web db:generate --custom --name <nombre>`). **Una migración aplicada no se edita.**
- **Tests:** `apps/web/db/migrations.test.ts` aplica las migraciones reales en PGlite (Postgres en proceso) y prueba checks, índices únicos y triggers.
- **Base de desarrollo:**

```bash
createdb kiosco_dev
echo 'DATABASE_URL=postgres://<tu-usuario>@localhost:5432/kiosco_dev' >> apps/web/.env.local
pnpm db:migrate
pnpm admin:crear
```

### Convenciones de la base

- Todo importe se guarda en **centavos enteros**: `bigint` en Postgres, `INTEGER` en SQLite y `number` en TS. Solo se pasa a decimales al armar requests a ARCA (`toArcaImporte`).
- Los porcentajes y márgenes se guardan en **puntos básicos** (1% = 100).
- Las tablas sincronizables tienen `id` (UUID v7 generado en el cliente), `comercio_id`, `created_at`, `updated_at`, `deleted_at` y `version`. El trigger `tocar_fila` mantiene `updated_at` y `version`; las de auditoría son append-only (`bloquear_update`).
- **Credenciales:** contraseñas con argon2id (`credenciales`), PIN con bcrypt `$2b$` (lo verifica la caja offline). Sesiones y tokens de caja se guardan solo como SHA-256.

## Despliegue en el VPS

Ubuntu 24.04 con nginx, Postgres, Node 22 (nvm) y pm2 ya instalados. La app corre en `127.0.0.1:3010` detrás de nginx, en `https://kiosco.salvacastro.com.ar` (provisorio hasta tener el dominio del cliente).

**Una sola vez:**

```bash
# 1. DNS: registro A kiosco.salvacastro.com.ar → IP del VPS.
# 2. Clave de deploy (solo lectura) para el repo privado:
ssh-keygen -t ed25519 -f ~/.ssh/kiosco_deploy -N "" -C kiosco-vps
cat ~/.ssh/kiosco_deploy.pub   # GitHub → repo → Settings → Deploy keys → Add (sin write)
cat >> ~/.ssh/config <<'CFG'
Host github-kiosco
  HostName github.com
  IdentityFile ~/.ssh/kiosco_deploy
  IdentitiesOnly yes
CFG
git clone git@github-kiosco:salvador-castro/kiosco-pos.git ~/kiosco-pos
corepack enable
# 3. Base y rol (la contraseña la pide sin mostrarla):
openssl rand -base64 24 | tr -d '/+='          # generá una y copiala
sudo -u postgres createuser --pwprompt kiosco
sudo -u postgres createdb -O kiosco kiosco
# 4. Variables (no se commitean):
cd ~/kiosco-pos/apps/web
read -rsp 'Contraseña del rol kiosco: ' PGPW; echo   # no queda en el historial
umask 077
printf 'DATABASE_URL=postgres://kiosco:%s@localhost:5432/kiosco\n' "$PGPW" > .env.local
printf 'ENCRYPTION_KEY=%s\n' "$(openssl rand -base64 32)" >> .env.local
printf 'localhost:5432:kiosco:kiosco:%s\n' "$PGPW" >> ~/.pgpass
unset PGPW; umask 022
# 5. Primer deploy y admin:
cd ~/kiosco-pos && ./deploy/deploy.sh
pnpm admin:crear
# 6. nginx + HTTPS:
sudo cp deploy/nginx/kiosco.conf /etc/nginx/sites-available/kiosco
sudo ln -s /etc/nginx/sites-available/kiosco /etc/nginx/sites-enabled/kiosco
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d kiosco.salvacastro.com.ar
# 7. Backups a Drive: instalar rclone, crear el remoto "drive" (pide autorizar en el navegador)
sudo apt install rclone && rclone config
crontab -e   # 15 3 * * * $HOME/kiosco-pos/deploy/backup-db.sh >> $HOME/kiosco-backup.log 2>&1
```

**Vincular una PC (F2.1c):** en una instalación nueva, la app abre "Vincular esta PC": un admin o el dueño ingresa con su cuenta del panel (email, contraseña y código), elige la sede y la caja, y la PC descarga el comercio, las sedes, las cajas y los usuarios con PIN. El token de la caja queda en el almacén seguro del sistema. "Reemplazar PC" revoca la PC anterior de esa caja. El asistente local queda solo en desarrollo.

**Cada deploy:** `cd ~/kiosco-pos && ./deploy/deploy.sh` (pull, build, migraciones, `pm2 reload`; si algo falla sigue la versión anterior). Logs: `pm2 logs kiosco-web`.

**Restaurar un backup:** bajarlo de Drive (`rclone copy drive:kiosco-pos/backups/<archivo> .`) y `pg_restore --clean --no-owner -h localhost -U kiosco -d kiosco <archivo>`.

**Alertas por mail:** `pnpm --filter @kiosco/web monitoreo` revisa el estado (facturas rechazadas o que llevan mucho sin autorizar) y manda un mail si hay algo. Configurar en `apps/web/.env.local`: `ALERTA_SMTP_URL` (con Gmail, una [clave de aplicación](https://myaccount.google.com/apppasswords), p. ej. `smtps://usuario%40gmail.com:clave-de-app@smtp.gmail.com:465`) y `ALERTA_EMAIL_DESTINO`. Cron cada 20 min:

```bash
crontab -e   # */20 * * * * cd $HOME/kiosco-pos/apps/web && $HOME/.local/share/pnpm/pnpm monitoreo >> $HOME/kiosco-monitoreo.log 2>&1
```

No reenvía la misma alerta en cada corrida: solo cuando cambian los problemas o pasan 6 h (estado en `apps/web/.monitoreo-estado.json`, configurable con `MONITOREO_ESTADO`).

## Facturación (ARCA): probar en producción

Procedimiento para activar la facturación electrónica. El sistema nuevo reemplaza al viejo: **nunca conviven** (ARCA no da un segundo ticket de acceso WSAA para el mismo certificado mientras el viejo tenga uno vigente, hasta 12 h).

1. **Deploy al día:** `cd ~/kiosco-pos && ./deploy/deploy.sh` (aplica migraciones hasta la `0022`).
2. **Datos fiscales de la sede** (Panel → Sedes y cajas → Campus → Datos fiscales): CUIT `33-71441574-9`, condición **Responsable Inscripto**, **punto de venta 6**.
3. **Certificado y ambiente** (Panel → Facturación): el certificado de producción ya está cargado. Para probar sin facturas reales hace falta un certificado de **homologación** (se genera en ARCA con WSASS; el de producción no sirve ahí). Para probar directo en producción con el certificado real: **Pasar a producción** y **activar Campus**.
4. **Vender el producto de prueba** (`prueba`, $1) en la caja **cobrando con tarjeta o transferencia** — una venta **100% en efectivo imprime comanda y no va a ARCA** (ver "Efectivo = comanda" abajo). Tiene que salir la **Factura B** con CAE y QR; escaneá el QR con el celular (abre la página de ARCA).
5. **Switchover real:** apagar el sistema viejo **la noche anterior** (para que su ticket de acceso WSAA venza), y recién entonces pasar a producción y activar. La numeración sigue desde el último comprobante autorizado en ARCA.

**Efectivo = comanda (decisión del 25/12):** una venta pagada íntegramente en efectivo no se factura: imprime una comanda (pedido no fiscal) y nunca llama a ARCA. Solo factura una venta con al menos un pago no-efectivo (tarjeta, transferencia, vale). La regla vive en `seFactura()` (caja) y `crearComprobantesPendientes()` (servidor).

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

La API es la única que habla con Postgres (sin RLS), así que cada endpoint se arma con `apiRoute()` (`apps/web/lib/server/api.ts`):

```ts
export const POST = apiRoute(
  { permiso: 'catalogo.abm', body: productoSchema },
  async ({ auth, body }) => {
    // auth.comercioId y auth.rol salen de la sesión, nunca del request
    await db()
      .insert(productos)
      .values({ ...body, comercioId: auth.comercioId })
    return Response.json({ ok: true })
  },
)
```

- `requireAuth`: toma el token de sesión (`Authorization: Bearer …` o la cookie `kiosco_sesion` del panel), lo busca por su SHA-256 en `sesiones` (no revocada, no vencida, perfil activo de un comercio no borrado) y exige MFA verificado. Responde 401. Con cookie, los POST/PUT/DELETE exigen `Origin` del mismo host (CSRF).
- **Login del panel** (`/api/auth/login` → `/api/auth/mfa/enrolar` la primera vez → `/api/auth/mfa/verificar` → `/api/auth/logout`): contraseña argon2id, TOTP obligatorio con el secreto cifrado (AES-256-GCM, `ENCRYPTION_KEY`), sesión previa al MFA de 10 min y de 12 h después (con token nuevo), 5 fallos seguidos bloquean 15 min. Todo queda en `eventos_panel`. Lógica en `lib/server/panel/sesion.ts`, probada con PGlite.
- `requirePermiso`: aplica la matriz de `@kiosco/shared` (`can`). Responde 403.
- Cualquier `comercio_id` o `comercioId` en el body (en cualquier nivel) o en la query se rechaza con **400**.
- Los errores no controlados devuelven un 500 genérico, sin filtrar detalles.
- Toda query tiene que filtrar o escribir con `auth.comercioId`.

## Instalador `.exe`

**Local:**

```powershell
pnpm build:exe
# → apps\desktop\src-tauri\target\release\bundle\nsis\Kiosco POS_<versión>_x64-setup.exe
```

**CI:** el workflow `Desktop (.exe)` corre en `windows-latest` en cada push a `main` que toque la app desktop, o de forma manual (_Actions → Run workflow_). El instalador queda como artefacto del workflow.

### Publicar una versión

1. `pnpm version:desktop X.Y.Z` (sincroniza `package.json`, `tauri.conf.json`, `Cargo.toml` y `Cargo.lock`) y commit.
2. Tag: `git tag vX.Y.Z && git push --tags`.
3. La CI crea un **Release en borrador** con el `.exe` (y, con la firma configurada, `latest.json` y la firma). Revisalo y **publicalo**: recién ahí las cajas ven la actualización.

### Actualización automática

Las cajas preguntan cada 30 minutos a **nuestro servidor** (`/api/caja/actualizacion`, con el token de la caja) si hay una versión publicada más nueva. Como el repo es privado, el servidor lee el último Release publicado de GitHub con su propio token y le pasa el instalador a la caja. La caja verifica la firma con la clave pública que lleva adentro: ni el servidor ni GitHub pueden colarle un instalador que no firmó la CI. En la caja aparece **"Actualizar a X.Y.Z"** arriba; instala solo con el turno de esa caja cerrado y se reinicia sola (las ventas y la cola quedan guardadas).

Configuración, una sola vez:

1. **Clave de firma** (en tu máquina, no en el repo):
   ```bash
   pnpm --filter @kiosco/desktop tauri signer generate -w ~/.tauri/kiosco-pos.key
   ```
   Elegí una contraseña. Guardá **la clave privada y la contraseña** en tu gestor de contraseñas: si se pierden, las cajas no aceptan más actualizaciones y hay que reinstalar a mano en cada PC.
2. **GitHub → Settings → Secrets and variables → Actions:**
   - Secrets: `TAURI_SIGNING_PRIVATE_KEY` (el contenido de `~/.tauri/kiosco-pos.key`) y `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
   - Variables: `KIOSCO_UPDATER_PUBKEY` (el contenido de `~/.tauri/kiosco-pos.key.pub`).
3. **VPS:** un token de GitHub _fine-grained_ solo para este repo, con permiso **Contents: Read-only**, en `apps/web/.env.local` como `ACTUALIZACIONES_GITHUB_TOKEN=…`; después `pm2 reload kiosco-web`.
4. **La primera versión con la clave se instala a mano** en cada PC (las anteriores no la tienen). Desde ahí, se actualizan solas.

Sin la clave (builds locales, `pnpm dev:desktop` o la CI sin los secrets) la app funciona igual pero no se actualiza sola.

> **Firma de código (pendiente):** Windows SmartScreen advierte que el instalador no está firmado ("Descargar archivo no seguro" en Chrome, "Más información → Ejecutar de todas formas"). Es independiente de la firma de actualizaciones: hace falta un certificado de firma de código (por ejemplo, Azure Trusted Signing o un certificado OV). Con la actualización automática solo se ve la primera vez que se instala a mano.
