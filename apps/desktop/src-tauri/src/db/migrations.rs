//! Startup migrations: backup → apply each pending migration in its own transaction.

use rusqlite::Connection;
use std::{
    fs,
    path::{Path, PathBuf},
};

use super::DbError;

include!(concat!(env!("OUT_DIR"), "/migrations.rs"));

/// Number of backups kept in `<data dir>/backups`.
const BACKUPS_KEPT: usize = 5;

#[derive(Debug, serde::Serialize, Clone)]
pub struct MigrationReport {
    pub from_version: i64,
    pub to_version: i64,
    pub applied: Vec<String>,
    pub backup: Option<PathBuf>,
}

pub fn current_version(conn: &Connection) -> Result<i64, DbError> {
    Ok(conn.query_row("PRAGMA user_version", [], |r| r.get(0))?)
}

/// Applies pending migrations. Before touching an existing database it writes a
/// consistent snapshot with `VACUUM INTO` so a failed upgrade can be restored by hand.
pub fn run(
    conn: &mut Connection,
    backups_dir: Option<&Path>,
    app_version: &str,
) -> Result<MigrationReport, DbError> {
    run_with(conn, MIGRATIONS, backups_dir, app_version)
}

pub(crate) fn run_with(
    conn: &mut Connection,
    migrations: &[(&str, &str)],
    backups_dir: Option<&Path>,
    app_version: &str,
) -> Result<MigrationReport, DbError> {
    let from = current_version(conn)?;
    let total = migrations.len() as i64;
    if from > total {
        return Err(DbError::Migration(format!(
            "la base local está en la versión {from}, más nueva que esta app ({total}). \
             Instalá una versión más reciente de Kiosco POS."
        )));
    }

    let mut report = MigrationReport {
        from_version: from,
        to_version: from,
        applied: vec![],
        backup: None,
    };
    if from == total {
        return Ok(report);
    }

    if let (true, Some(dir)) = (from > 0, backups_dir) {
        report.backup = Some(backup(conn, dir, app_version, from)?);
    }

    for (i, (name, sql)) in migrations.iter().enumerate().skip(from as usize) {
        apply(conn, i as i64 + 1, name, sql)?;
        report.applied.push((*name).to_string());
        report.to_version = i as i64 + 1;
    }
    Ok(report)
}

/// SQLite's recommended schema-change procedure: FKs off *outside* the transaction
/// (drizzle-kit recreates tables on ALTER), migrate, verify FKs, commit, FKs back on.
fn apply(conn: &mut Connection, version: i64, name: &str, sql: &str) -> Result<(), DbError> {
    conn.execute_batch("PRAGMA foreign_keys = OFF")?;
    let result = (|| -> Result<(), DbError> {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)
            .map_err(|e| DbError::Migration(format!("{name}: {e}")))?;
        let violations: i64 =
            tx.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| {
                r.get(0)
            })?;
        if violations > 0 {
            return Err(DbError::Migration(format!(
                "{name}: deja {violations} claves foráneas inválidas"
            )));
        }
        tx.pragma_update(None, "user_version", version)?;
        tx.commit()?;
        Ok(())
    })();
    conn.execute_batch("PRAGMA foreign_keys = ON")?;
    result
}

fn backup(conn: &Connection, dir: &Path, app_version: &str, from: i64) -> Result<PathBuf, DbError> {
    fs::create_dir_all(dir)?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or_default();
    let path = dir.join(format!("kiosco-v{from}-app{app_version}-{stamp}.db"));
    conn.execute("VACUUM INTO ?1", [path.to_string_lossy()])?;
    prune_backups(dir)?;
    Ok(path)
}

fn prune_backups(dir: &Path) -> Result<(), DbError> {
    let mut files: Vec<_> = fs::read_dir(dir)?
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().starts_with("kiosco-v"))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    files.sort_by_key(|f| std::cmp::Reverse(f.0));
    for (_, path) in files.into_iter().skip(BACKUPS_KEPT) {
        let _ = fs::remove_file(path);
    }
    Ok(())
}
