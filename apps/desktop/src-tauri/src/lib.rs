mod actualizacion;
mod db;
mod impresora;
mod pin;
mod servidor;

use db::{
    Db,
    commands::{DbState, db_batch, db_info, db_query},
    migrations,
};
use serde::Serialize;
use tauri::Manager;

#[derive(Serialize)]
struct AppInfo {
    version: String,
    os: &'static str,
    arch: &'static str,
}

/// Smoke-test command used by the UI to confirm the Rust bridge works.
#[tauri::command]
fn app_info(app: tauri::AppHandle) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
    }
}

/// Opens `%APPDATA%\ar.kiosco.pos\kiosco.db` and applies pending migrations
/// (with a backup in `backups\`) before the UI touches the database.
fn init_db(app: &tauri::AppHandle) -> Result<(Db, migrations::MigrationReport), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let db = Db::open(&dir.join("kiosco.db")).map_err(|e| e.to_string())?;
    let version = app.package_info().version.to_string();
    let report = db
        .with_conn(|conn| migrations::run(conn, Some(&dir.join("backups")), &version))
        .map_err(|e| e.to_string())?;
    Ok((db, report))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let state = init_db(app.handle());
            if let Err(e) = &state {
                eprintln!("[db] error al iniciar la base local: {e}");
            }
            app.manage(DbState(state));
            let servidor = servidor::Servidor::new(&app.package_info().version.to_string());
            if let Err(e) = &servidor {
                eprintln!("[servidor] {e}");
            }
            app.manage(servidor);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            db_query,
            db_batch,
            db_info,
            pin::pin_hash,
            pin::pin_verificar,
            impresora::impresoras_listar,
            impresora::imprimir_raw,
            servidor::servidor_url,
            servidor::servidor_login,
            servidor::servidor_mfa_enrolar,
            servidor::servidor_mfa_verificar,
            servidor::servidor_sedes,
            servidor::servidor_vincular,
            servidor::servidor_cerrar_sesion,
            servidor::dispositivo_estado,
            servidor::sync_push,
            servidor::sync_pull,
            servidor::arca_facturar,
            actualizacion::actualizacion_habilitada,
            actualizacion::actualizacion_buscar,
            actualizacion::actualizacion_instalar
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar la aplicación");
}
