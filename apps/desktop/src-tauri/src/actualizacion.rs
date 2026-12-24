//! Auto-update (tauri-plugin-updater). The caja asks its own server, with its device token,
//! whether a newer build exists; the server proxies the latest published GitHub release
//! (private repo). The installer's signature is checked against the public key built into
//! this binary (`KIOSCO_UPDATER_PUBKEY` at build time, set by CI): without it, the app
//! never updates itself (local and dev builds).

use serde::Serialize;
use std::time::Duration;
use tauri::{AppHandle, Url};
use tauri_plugin_updater::{Updater, UpdaterExt};

use crate::servidor::{ErrorServidor, Estado, Resultado, servidor};

const PUBKEY: Option<&str> = option_env!("KIOSCO_UPDATER_PUBKEY");

#[derive(Serialize)]
pub struct Disponible {
    version: String,
    notas: Option<String>,
}

fn error(e: impl std::fmt::Display) -> ErrorServidor {
    ErrorServidor::local("actualizacion", format!("No se pudo actualizar: {e}"))
}

fn updater(app: &AppHandle, estado: &Estado<'_>) -> Resultado<Updater> {
    let pubkey = PUBKEY
        .map(str::trim)
        .filter(|k| !k.is_empty())
        .ok_or_else(|| {
            ErrorServidor::local("sin_actualizador", "Esta versión no se actualiza sola")
        })?;
    let s = servidor(estado)?;
    let token = s.token_caja()?;
    let url = format!(
        "{}/api/caja/actualizacion?target={{{{target}}}}&arch={{{{arch}}}}&version={{{{current_version}}}}",
        s.base
    );
    app.updater_builder()
        .pubkey(pubkey)
        .endpoints(vec![Url::parse(&url).map_err(error)?])
        .map_err(error)?
        .header("Authorization", format!("Bearer {token}"))
        .map_err(error)?
        .header("x-kiosco-cliente", "caja")
        .map_err(error)?
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(error)
}

/// Whether this build can update itself (has the public key).
#[tauri::command]
pub fn actualizacion_habilitada() -> bool {
    PUBKEY.is_some_and(|k| !k.trim().is_empty())
}

/// A newer published version for this platform, if any.
#[tauri::command]
pub async fn actualizacion_buscar(
    app: AppHandle,
    estado: Estado<'_>,
) -> Resultado<Option<Disponible>> {
    let u = updater(&app, &estado)?;
    let r = u.check().await.map_err(error)?;
    Ok(r.map(|x| Disponible {
        version: x.version,
        notas: x.body.filter(|b| !b.trim().is_empty()),
    }))
}

/// Downloads, verifies and installs the update, then restarts the app. On Windows the
/// installer (passive) closes the app itself.
#[tauri::command]
pub async fn actualizacion_instalar(app: AppHandle, estado: Estado<'_>) -> Resultado<()> {
    let u = updater(&app, &estado)?;
    let Some(update) = u.check().await.map_err(error)? else {
        return Err(ErrorServidor::local(
            "sin_actualizacion",
            "Ya tenés la última versión",
        ));
    };
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(error)?;
    app.restart();
}
