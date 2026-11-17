//! Tauri commands. They run on a blocking thread so SQLite never stalls the UI thread.

use super::{Db, DbError, QueryResult, Statement, migrations::MigrationReport};
use tauri::State;

#[derive(serde::Serialize, Clone)]
pub struct DbInfo {
    pub path: String,
    pub schema_version: i64,
    pub sqlite_version: String,
    pub migration: MigrationReport,
}

/// Startup result. If opening/migrating failed the app still starts so the UI can show
/// the error (with the backup path) instead of a blank window.
pub struct DbState(pub Result<(Db, MigrationReport), String>);

impl DbState {
    pub(crate) fn get(&self) -> Result<(Db, MigrationReport), DbError> {
        self.0
            .clone()
            .map_err(|e| DbError::Invalid(format!("la base local no está disponible: {e}")))
    }
}

pub(crate) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, DbError> + Send + 'static,
) -> Result<T, DbError> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| DbError::Invalid(format!("tarea SQLite abortada: {e}")))?
}

#[tauri::command]
pub async fn db_query(state: State<'_, DbState>, stmt: Statement) -> Result<QueryResult, DbError> {
    let (db, _) = state.get()?;
    blocking(move || db.query(&stmt)).await
}

#[tauri::command]
pub async fn db_batch(
    state: State<'_, DbState>,
    stmts: Vec<Statement>,
) -> Result<Vec<QueryResult>, DbError> {
    let (db, _) = state.get()?;
    blocking(move || db.batch(&stmts)).await
}

#[tauri::command]
pub async fn db_info(state: State<'_, DbState>) -> Result<DbInfo, DbError> {
    let (db, migration) = state.get()?;
    blocking(move || {
        db.with_conn(|conn| {
            Ok(DbInfo {
                path: db.path.to_string_lossy().into_owned(),
                schema_version: super::migrations::current_version(conn)?,
                sqlite_version: conn.query_row("select sqlite_version()", [], |r| r.get(0))?,
                migration,
            })
        })
    })
    .await
}
