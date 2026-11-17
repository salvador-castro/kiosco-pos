//! PIN hashing (bcrypt). Hashes are created and checked here so the UI never handles them:
//! `pin_verificar` reads `perfiles.pin_hash` itself and only returns a boolean.
//!
//! Compatible with the `$2a$` hashes from pgcrypto's `crypt(pin, gen_salt('bf', 10))`
//! (Supabase seed / Fase 2 sync) and with the `$2b$` hashes this module generates.

use crate::db::{
    Db, DbError,
    commands::{DbState, blocking},
};
use rusqlite::OptionalExtension;
use tauri::State;

pub const PIN_COSTO: u32 = 10;
/// Upper bound for any role (shared `PIN_LARGO`); format rules per role live in TS.
const PIN_MAX_LARGO: usize = 8;

fn validar(pin: &str) -> Result<(), DbError> {
    if pin.is_empty() || pin.len() > PIN_MAX_LARGO || !pin.bytes().all(|b| b.is_ascii_digit()) {
        return Err(DbError::Invalid("PIN con formato inválido".into()));
    }
    Ok(())
}

pub fn hash_pin(pin: &str) -> Result<String, DbError> {
    validar(pin)?;
    bcrypt::hash(pin, PIN_COSTO)
        .map_err(|e| DbError::Invalid(format!("no se pudo hashear el PIN: {e}")))
}

/// A malformed stored hash counts as "no match" (never as an error that could be retried
/// differently by the UI).
pub fn verificar_hash(pin: &str, hash: &str) -> bool {
    validar(pin).is_ok() && bcrypt::verify(pin, hash).unwrap_or(false)
}

/// True only if the perfil exists, is active, not deleted, and the PIN matches.
pub fn verificar_perfil(db: &Db, perfil_id: &str, pin: &str) -> Result<bool, DbError> {
    let hash: Option<String> = db.with_conn(|conn| {
        Ok(conn
            .query_row(
                "select pin_hash from perfiles where id = ?1 and activo = 1 and deleted_at is null",
                [perfil_id],
                |r| r.get(0),
            )
            .optional()?)
    })?;
    Ok(hash.is_some_and(|h| verificar_hash(pin, &h)))
}

#[tauri::command]
pub async fn pin_hash(pin: String) -> Result<String, DbError> {
    blocking(move || hash_pin(&pin)).await
}

#[tauri::command]
pub async fn pin_verificar(
    state: State<'_, DbState>,
    perfil_id: String,
    pin: String,
) -> Result<bool, DbError> {
    let (db, _) = state.get()?;
    blocking(move || verificar_perfil(&db, &perfil_id, &pin)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;

    /// crypt_blowfish (Openwall) test vector: the same implementation pgcrypto uses,
    /// so this is the `$2a$` format of the Supabase seed.
    const PGCRYPTO_2A: &str = "$2a$05$CCCCCCCCCCCCCCCCCCCCC.E5YPO9kmyuRGyh0XouQYb4YMJKvyOeW";

    #[test]
    fn verifica_hash_2a_de_pgcrypto() {
        assert!(bcrypt::verify("U*U", PGCRYPTO_2A).unwrap());
        assert!(!bcrypt::verify("U*V", PGCRYPTO_2A).unwrap());
    }

    /// Hash from `bcryptjs` (scripts/reset-pin.ts, dev only) for the throwaway PIN 730194.
    const BCRYPTJS_2B: &str = "$2b$10$FzLUoRZI7H1vBfsTfW4v1.gA2SiUGe63QhKeMKJDSFMBVvugQ/Tzm";

    #[test]
    fn verifica_hash_de_bcryptjs() {
        assert!(verificar_hash("730194", BCRYPTJS_2B));
        assert!(!verificar_hash("730195", BCRYPTJS_2B));
    }

    #[test]
    fn hash_y_verificacion() {
        let h = hash_pin("482613").unwrap();
        assert!(h.starts_with("$2b$10$"));
        assert!(verificar_hash("482613", &h));
        assert!(!verificar_hash("482614", &h));
        // Same PIN → different salt.
        assert_ne!(h, hash_pin("482613").unwrap());
    }

    #[test]
    fn rechaza_formato_invalido() {
        for pin in ["", "12a4", "123456789", "１２３４"] {
            assert!(hash_pin(pin).is_err(), "{pin:?}");
        }
        assert!(!verificar_hash("", "$2b$10$x"));
    }

    #[test]
    fn hash_corrupto_no_verifica() {
        assert!(!verificar_hash("4826", "no-es-bcrypt"));
    }

    #[test]
    fn verifica_contra_perfiles() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(&dir.path().join("kiosco.db")).unwrap();
        db.with_conn(|c| migrations::run(c, None, "test")).unwrap();
        let h = hash_pin("4826").unwrap();
        db.with_conn(|c| {
            c.execute(
                "insert into perfiles (id, nombre, rol, pin_hash) values ('p1', 'Ana', 'cajero', ?1), ('p2', 'Beto', 'cajero', ?1)",
                [&h],
            )?;
            c.execute("update perfiles set activo = 0 where id = 'p2'", [])?;
            Ok(())
        })
        .unwrap();

        assert!(verificar_perfil(&db, "p1", "4826").unwrap());
        assert!(!verificar_perfil(&db, "p1", "4827").unwrap());
        assert!(
            !verificar_perfil(&db, "p2", "4826").unwrap(),
            "perfil inactivo"
        );
        assert!(!verificar_perfil(&db, "nadie", "4826").unwrap());
    }
}
