//! Client of the own server (`apps/web`) for "Vincular esta PC" (F2.1c) and, later, sync.
//!
//! Secrets never reach the webview:
//! - the admin's session token (login + MFA, only to link the PC) lives in memory here and is
//!   revoked right after linking;
//! - the device token of the caja goes to the OS secure store (Windows Credential Manager,
//!   macOS Keychain, Secret Service on Linux), never to SQLite.
//!
//! The server URL is fixed at build time (`KIOSCO_API_URL`, default production). Debug builds
//! also read it at runtime, to point `pnpm dev:desktop` at a local `pnpm dev:web`.

use serde::Serialize;
use serde_json::{Value, json};
use std::sync::Mutex;
use std::time::Duration;

const URL_PRODUCCION: &str = "https://kiosco.salvacastro.com.ar";
const KEYRING_SERVICIO: &str = "ar.kiosco.pos";
const KEYRING_USUARIO: &str = "dispositivo-caja";

/// Error shown by the UI: same shape as the API's `{ error: { code, message } }`.
#[derive(Debug, Serialize, PartialEq)]
pub struct ErrorServidor {
    pub status: u16,
    pub code: String,
    pub message: String,
}

impl ErrorServidor {
    pub(crate) fn local(code: &str, message: impl Into<String>) -> Self {
        Self {
            status: 0,
            code: code.into(),
            message: message.into(),
        }
    }
}

pub(crate) type Resultado<T> = Result<T, ErrorServidor>;

pub struct Servidor {
    http: reqwest::Client,
    pub(crate) base: String,
    /// Admin session (Bearer) while linking the PC.
    sesion: Mutex<Option<String>>,
    /// Device token, read once from the keyring (each read may hit the OS store).
    dispositivo: Mutex<Option<String>>,
}

/// http is only accepted for localhost (development); anything else must be https.
pub fn validar_base(url: &str) -> Result<String, String> {
    let url = url.trim().trim_end_matches('/');
    let local = ["http://localhost", "http://127.0.0.1"]
        .iter()
        .any(|p| url == *p || url.starts_with(&format!("{p}:")));
    if url.starts_with("https://") || local {
        Ok(url.to_string())
    } else {
        Err(format!(
            "URL del servidor inválida (tiene que ser https): {url}"
        ))
    }
}

fn base_configurada() -> String {
    #[cfg(debug_assertions)]
    if let Ok(url) = std::env::var("KIOSCO_API_URL") {
        return url;
    }
    option_env!("KIOSCO_API_URL")
        .unwrap_or(URL_PRODUCCION)
        .to_string()
}

/// Removes `clave` from a JSON object and returns it as a string (tokens stay in Rust).
pub fn extraer_token(v: &mut Value, clave: &str) -> Option<String> {
    v.as_object_mut()?
        .remove(clave)?
        .as_str()
        .map(str::to_string)
}

/// Maps a non-2xx API response body to an error for the UI.
pub fn error_de_respuesta(status: u16, cuerpo: &Value) -> ErrorServidor {
    let e = &cuerpo["error"];
    ErrorServidor {
        status,
        code: e["code"].as_str().unwrap_or("error").to_string(),
        message: e["message"]
            .as_str()
            .map(str::to_string)
            .unwrap_or_else(|| format!("El servidor respondió {status}")),
    }
}

fn nombre_equipo() -> Option<String> {
    for var in ["COMPUTERNAME", "HOSTNAME"] {
        if let Ok(v) = std::env::var(var)
            && !v.trim().is_empty()
        {
            return Some(v.trim().to_string());
        }
    }
    std::process::Command::new("hostname")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn keyring() -> Resultado<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICIO, KEYRING_USUARIO).map_err(|e| {
        ErrorServidor::local(
            "keyring",
            format!("No se pudo abrir el almacén seguro del sistema: {e}"),
        )
    })
}

fn guardar_token_dispositivo(token: &str) -> Resultado<()> {
    keyring()?.set_password(token).map_err(|e| {
        ErrorServidor::local(
            "keyring",
            format!("No se pudo guardar el token de la caja: {e}"),
        )
    })
}

pub fn token_dispositivo() -> Option<String> {
    keyring().ok()?.get_password().ok()
}

impl Servidor {
    pub fn new(version_app: &str) -> Result<Self, String> {
        let base = validar_base(&base_configurada())?;
        let http = reqwest::Client::builder()
            .user_agent(format!("KioscoPOS/{version_app}"))
            .timeout(Duration::from_secs(20))
            .connect_timeout(Duration::from_secs(8))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self {
            http,
            base,
            sesion: Mutex::new(None),
            dispositivo: Mutex::new(None),
        })
    }

    fn sesion(&self) -> Resultado<String> {
        self.sesion.lock().unwrap().clone().ok_or_else(|| {
            ErrorServidor::local("sin_sesion", "Volvé a ingresar con tu email y contraseña")
        })
    }

    pub(crate) fn token_caja(&self) -> Resultado<String> {
        let mut cache = self.dispositivo.lock().unwrap();
        if cache.is_none() {
            *cache = token_dispositivo();
        }
        cache.clone().ok_or_else(|| {
            ErrorServidor::local("sin_vincular", "Esta PC no está vinculada al servidor")
        })
    }

    fn set_sesion(&self, token: Option<String>) {
        *self.sesion.lock().unwrap() = token;
    }

    async fn pedir(
        &self,
        metodo: reqwest::Method,
        ruta: &str,
        cuerpo: Option<Value>,
        bearer: Option<&str>,
    ) -> Resultado<Value> {
        let mut req = self
            .http
            .request(metodo, format!("{}{ruta}", self.base))
            .header("x-kiosco-cliente", "caja");
        if let Some(t) = bearer {
            req = req.bearer_auth(t);
        }
        if let Some(c) = cuerpo {
            req = req.json(&c);
        }
        let res = req.send().await.map_err(|e| {
            ErrorServidor::local(
                "sin_conexion",
                format!("No se pudo conectar con el servidor ({}): {e}", self.base),
            )
        })?;
        let status = res.status().as_u16();
        let cuerpo: Value = res.json().await.unwrap_or(Value::Null);
        if (200..300).contains(&status) {
            Ok(cuerpo)
        } else {
            Err(error_de_respuesta(status, &cuerpo))
        }
    }
}

pub(crate) type Estado<'a> = tauri::State<'a, Result<Servidor, String>>;

pub(crate) fn servidor<'a>(s: &'a Estado<'_>) -> Resultado<&'a Servidor> {
    s.inner()
        .as_ref()
        .map_err(|e| ErrorServidor::local("config", e.clone()))
}

#[tauri::command]
pub fn servidor_url(estado: Estado<'_>) -> Resultado<String> {
    Ok(servidor(&estado)?.base.clone())
}

/// Step 1: email + password. Returns `{ paso: "enrolar" | "verificar" }`.
#[tauri::command]
pub async fn servidor_login(
    estado: Estado<'_>,
    email: String,
    password: String,
) -> Resultado<Value> {
    let s = servidor(&estado)?;
    s.set_sesion(None);
    let mut r = s
        .pedir(
            reqwest::Method::POST,
            "/api/auth/login",
            Some(json!({ "email": email, "password": password })),
            None,
        )
        .await?;
    s.set_sesion(extraer_token(&mut r, "token"));
    Ok(r)
}

/// First login of that user: `{ qr, secreto }` for the authenticator app.
#[tauri::command]
pub async fn servidor_mfa_enrolar(estado: Estado<'_>) -> Resultado<Value> {
    let s = servidor(&estado)?;
    let t = s.sesion()?;
    s.pedir(
        reqwest::Method::POST,
        "/api/auth/mfa/enrolar",
        Some(json!({})),
        Some(&t),
    )
    .await
}

#[tauri::command]
pub async fn servidor_mfa_verificar(estado: Estado<'_>, codigo: String) -> Resultado<()> {
    let s = servidor(&estado)?;
    let t = s.sesion()?;
    let mut r = s
        .pedir(
            reqwest::Method::POST,
            "/api/auth/mfa/verificar",
            Some(json!({ "codigo": codigo })),
            Some(&t),
        )
        .await?;
    s.set_sesion(extraer_token(&mut r, "token"));
    Ok(())
}

/// Sedes and cajas of the comercio (with `pcVinculada`), to pick where this PC goes.
#[tauri::command]
pub async fn servidor_sedes(estado: Estado<'_>) -> Resultado<Value> {
    let s = servidor(&estado)?;
    let t = s.sesion()?;
    s.pedir(reqwest::Method::GET, "/api/sedes", None, Some(&t))
        .await
}

/// Links this PC to the caja: the device token goes to the keyring and the admin session
/// is closed. Returns `{ sedeId, cajaId, descarga }` for the local database.
#[tauri::command]
pub async fn servidor_vincular(
    app: tauri::AppHandle,
    estado: Estado<'_>,
    caja_id: String,
    reemplazar: bool,
) -> Resultado<Value> {
    let s = servidor(&estado)?;
    let t = s.sesion()?;
    let mut r = s
        .pedir(
            reqwest::Method::POST,
            "/api/cajas/vincular",
            Some(json!({
                "cajaId": caja_id,
                "reemplazar": reemplazar,
                "nombreEquipo": nombre_equipo(),
                "versionApp": app.package_info().version.to_string(),
            })),
            Some(&t),
        )
        .await?;
    let token = extraer_token(&mut r, "token").ok_or_else(|| {
        ErrorServidor::local("respuesta", "El servidor no devolvió el token de la caja")
    })?;
    guardar_token_dispositivo(&token)?;
    *s.dispositivo.lock().unwrap() = Some(token);
    // The admin session was only for linking.
    let _ = s
        .pedir(
            reqwest::Method::POST,
            "/api/auth/logout",
            Some(json!({})),
            Some(&t),
        )
        .await;
    s.set_sesion(None);
    Ok(r)
}

/// Leaves the linking screen without linking: revokes the admin session.
#[tauri::command]
pub async fn servidor_cerrar_sesion(estado: Estado<'_>) -> Resultado<()> {
    let s = servidor(&estado)?;
    if let Ok(t) = s.sesion() {
        let _ = s
            .pedir(
                reqwest::Method::POST,
                "/api/auth/logout",
                Some(json!({})),
                Some(&t),
            )
            .await;
    }
    s.set_sesion(None);
    Ok(())
}

/// Whether this PC holds a device token, and if the server still accepts it.
/// `{ token: bool, valido: bool | null }` (null: no connection to check).
#[tauri::command]
pub async fn dispositivo_estado(estado: Estado<'_>) -> Resultado<Value> {
    let s = servidor(&estado)?;
    let Some(token) = token_dispositivo() else {
        return Ok(json!({ "token": false, "valido": false }));
    };
    match s
        .pedir(reqwest::Method::GET, "/api/caja/yo", None, Some(&token))
        .await
    {
        Ok(r) => Ok(json!({ "token": true, "valido": true, "caja": r })),
        Err(e) if e.status == 401 => Ok(json!({ "token": true, "valido": false })),
        Err(_) => Ok(json!({ "token": true, "valido": null })),
    }
}

/// Uploads a batch of the outbox: `{ cambios: [{ id, tabla, fila }] }` →
/// `{ aceptados, rechazados }`.
#[tauri::command]
pub async fn sync_push(estado: Estado<'_>, cambios: Value) -> Resultado<Value> {
    let s = servidor(&estado)?;
    let t = s.token_caja()?;
    s.pedir(
        reqwest::Method::POST,
        "/api/sync/push",
        Some(json!({ "cambios": cambios })),
        Some(&t),
    )
    .await
}

/// The caja's queue state, reported with the first pull page (the panel shows it).
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EstadoCola {
    pendientes: u64,
    con_error: u64,
    ultimo_error: Option<String>,
    errores_pull: u64,
    ultimo_error_pull: Option<String>,
}

/// Query string of the pull: cursor and, when given, the queue state.
fn query_pull(cursor: Option<&str>, cola: Option<&EstadoCola>) -> String {
    let mut q: Vec<String> = Vec::new();
    if let Some(c) = cursor {
        q.push(format!("cursor={}", codificar_query(c)));
    }
    if let Some(e) = cola {
        q.push("cola=1".into());
        q.push(format!("pendientes={}", e.pendientes));
        q.push(format!("con_error={}", e.con_error));
        q.push(format!("errores_pull={}", e.errores_pull));
        for (clave, v) in [
            ("ultimo_error", &e.ultimo_error),
            ("ultimo_error_pull", &e.ultimo_error_pull),
        ] {
            if let Some(v) = v {
                let corto: String = v.chars().take(300).collect();
                q.push(format!("{clave}={}", codificar_query(&corto)));
            }
        }
    }
    if q.is_empty() {
        "/api/sync/pull".into()
    } else {
        format!("/api/sync/pull?{}", q.join("&"))
    }
}

/// Changes since `cursor` (none: everything): `{ cambios, cursor, completo }`.
#[tauri::command]
pub async fn sync_pull(
    estado: Estado<'_>,
    cursor: Option<String>,
    cola: Option<EstadoCola>,
) -> Resultado<Value> {
    let s = servidor(&estado)?;
    let t = s.token_caja()?;
    let ruta = query_pull(cursor.as_deref(), cola.as_ref());
    s.pedir(reqwest::Method::GET, &ruta, None, Some(&t)).await
}

/// Asks the server to invoice a sale already pushed (or its credit note, if cancelled) and
/// returns its vouchers: `{ comprobantes: [...] }`.
#[tauri::command]
pub async fn arca_facturar(estado: Estado<'_>, venta_id: String) -> Resultado<Value> {
    let s = servidor(&estado)?;
    let t = s.token_caja()?;
    s.pedir(
        reqwest::Method::POST,
        "/api/arca/facturar",
        Some(json!({ "ventaId": venta_id })),
        Some(&t),
    )
    .await
}

/// The cursor is base64url (safe as is); anything else is percent-encoded.
fn codificar_query(v: &str) -> String {
    v.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_del_pull_con_estado_de_la_cola() {
        assert_eq!(query_pull(None, None), "/api/sync/pull");
        let e = EstadoCola {
            pendientes: 3,
            con_error: 1,
            ultimo_error: Some("invalido: Ya existe".into()),
            errores_pull: 0,
            ultimo_error_pull: None,
        };
        assert_eq!(
            query_pull(Some("abc_-"), Some(&e)),
            "/api/sync/pull?cursor=abc_-&cola=1&pendientes=3&con_error=1&errores_pull=0&ultimo_error=invalido%3A%20Ya%20existe"
        );
    }

    #[test]
    fn solo_https_salvo_localhost() {
        assert_eq!(
            validar_base("https://kiosco.ejemplo.com/").unwrap(),
            "https://kiosco.ejemplo.com"
        );
        assert!(validar_base("http://localhost:3000").is_ok());
        assert!(validar_base("http://127.0.0.1:3000").is_ok());
        assert!(validar_base("http://kiosco.ejemplo.com").is_err());
        assert!(validar_base("http://localhost.evil.com").is_err());
        assert!(validar_base("ftp://x").is_err());
    }

    #[test]
    fn cursor_en_la_query() {
        assert_eq!(codificar_query("eyJk-_9"), "eyJk-_9");
        assert_eq!(codificar_query("a+b/c="), "a%2Bb%2Fc%3D");
    }

    #[test]
    fn el_token_no_vuelve_a_la_ui() {
        let mut v = json!({ "paso": "verificar", "token": "secreto" });
        assert_eq!(extraer_token(&mut v, "token").as_deref(), Some("secreto"));
        assert_eq!(v, json!({ "paso": "verificar" }));
        assert_eq!(extraer_token(&mut json!({ "ok": true }), "token"), None);
        assert_eq!(extraer_token(&mut json!(null), "token"), None);
    }

    #[test]
    fn errores_de_la_api() {
        let e = error_de_respuesta(
            409,
            &json!({ "error": { "code": "caja_ocupada", "message": "Caja 1 ya tiene una PC" } }),
        );
        assert_eq!(
            e,
            ErrorServidor {
                status: 409,
                code: "caja_ocupada".into(),
                message: "Caja 1 ya tiene una PC".into()
            }
        );
        let e = error_de_respuesta(502, &Value::Null);
        assert_eq!(
            (e.code.as_str(), e.message.as_str()),
            ("error", "El servidor respondió 502")
        );
    }
}
