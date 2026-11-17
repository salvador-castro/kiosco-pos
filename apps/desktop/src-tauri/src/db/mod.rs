//! Local SQLite layer: one connection behind a mutex, real transactions via `batch`.
//!
//! The frontend uses Drizzle's `sqlite-proxy` driver, which calls the `db_query` and
//! `db_batch` commands. `db_batch` runs every statement in ONE transaction, so a sale
//! (venta + items + pagos + stock + outbox) is all-or-nothing.

pub mod commands;
pub mod migrations;

use rusqlite::{Connection, OpenFlags, types::Value as SqlValue};
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error(transparent)]
    Sqlite(#[from] rusqlite::Error),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error("migración fallida: {0}")]
    Migration(String),
    #[error("{0}")]
    Invalid(String),
}

impl Serialize for DbError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

/// Drizzle sqlite-proxy methods.
#[derive(Debug, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Method {
    Run,
    All,
    Values,
    Get,
}

#[derive(Debug, Deserialize)]
pub struct Statement {
    pub sql: String,
    #[serde(default)]
    pub params: Vec<Json>,
    pub method: Method,
}

/// Shape expected by Drizzle: `get` → one row (array) or null, others → array of rows.
#[derive(Debug, Serialize, PartialEq)]
pub struct QueryResult {
    pub rows: Json,
}

#[derive(Clone)]
pub struct Db {
    conn: Arc<Mutex<Connection>>,
    pub path: PathBuf,
}

impl Db {
    pub fn open(path: &Path) -> Result<Self, DbError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
        )?;
        configure(&conn)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
            path: path.to_path_buf(),
        })
    }

    pub fn with_conn<T>(
        &self,
        f: impl FnOnce(&mut Connection) -> Result<T, DbError>,
    ) -> Result<T, DbError> {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| DbError::Invalid("conexión SQLite envenenada".into()))?;
        f(&mut guard)
    }

    pub fn query(&self, stmt: &Statement) -> Result<QueryResult, DbError> {
        self.with_conn(|conn| exec(conn, stmt))
    }

    /// All statements in a single transaction; any error rolls everything back.
    pub fn batch(&self, stmts: &[Statement]) -> Result<Vec<QueryResult>, DbError> {
        self.with_conn(|conn| {
            let tx = conn.transaction()?;
            let results = stmts
                .iter()
                .map(|s| exec(&tx, s))
                .collect::<Result<Vec<_>, _>>()?;
            tx.commit()?;
            Ok(results)
        })
    }
}

fn configure(conn: &Connection) -> Result<(), DbError> {
    conn.busy_timeout(Duration::from_secs(5))?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;",
    )?;
    Ok(())
}

fn exec(conn: &Connection, stmt: &Statement) -> Result<QueryResult, DbError> {
    let params: Vec<SqlValue> = stmt
        .params
        .iter()
        .map(json_to_sql)
        .collect::<Result<_, _>>()?;
    let mut prepared = conn.prepare_cached(&stmt.sql)?;

    if stmt.method == Method::Run {
        prepared.execute(rusqlite::params_from_iter(params))?;
        return Ok(QueryResult {
            rows: Json::Array(vec![]),
        });
    }

    let cols = prepared.column_count();
    let mut rows = prepared.query(rusqlite::params_from_iter(params))?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        let mut values = Vec::with_capacity(cols);
        for i in 0..cols {
            values.push(sql_to_json(row.get::<_, SqlValue>(i)?));
        }
        out.push(Json::Array(values));
        if stmt.method == Method::Get {
            break;
        }
    }
    let rows = match stmt.method {
        // Drizzle maps a falsy `rows` to `undefined`; `[]` would become an all-undefined row.
        Method::Get => out.into_iter().next().unwrap_or(Json::Null),
        _ => Json::Array(out),
    };
    Ok(QueryResult { rows })
}

fn json_to_sql(v: &Json) -> Result<SqlValue, DbError> {
    Ok(match v {
        Json::Null => SqlValue::Null,
        Json::Bool(b) => SqlValue::Integer(i64::from(*b)),
        Json::Number(n) => match n.as_i64() {
            Some(i) => SqlValue::Integer(i),
            None => SqlValue::Real(
                n.as_f64()
                    .ok_or_else(|| DbError::Invalid(format!("número inválido: {n}")))?,
            ),
        },
        Json::String(s) => SqlValue::Text(s.clone()),
        // Drizzle json-mode columns arrive already stringified; this covers raw objects.
        other => SqlValue::Text(other.to_string()),
    })
}

fn sql_to_json(v: SqlValue) -> Json {
    match v {
        SqlValue::Null => Json::Null,
        SqlValue::Integer(i) => Json::from(i),
        SqlValue::Real(f) => Json::from(f),
        SqlValue::Text(s) => Json::String(s),
        SqlValue::Blob(b) => Json::Array(b.into_iter().map(Json::from).collect()),
    }
}

#[cfg(test)]
mod tests;
