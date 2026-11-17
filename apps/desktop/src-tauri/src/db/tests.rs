use super::*;
use serde_json::json;

fn stmt(sql: &str, params: Vec<Json>, method: Method) -> Statement {
    Statement {
        sql: sql.into(),
        params,
        method,
    }
}

fn migrated() -> (tempfile::TempDir, Db) {
    let dir = tempfile::tempdir().unwrap();
    let db = Db::open(&dir.path().join("kiosco.db")).unwrap();
    db.with_conn(|c| migrations::run(c, Some(&dir.path().join("backups")), "test"))
        .unwrap();
    (dir, db)
}

/// Minimal fixture: sede + caja + perfil + sesión abierta + producto.
fn seed(db: &Db) {
    db.batch(&[
        stmt(
            "insert into sedes (id, nombre, codigo) values ('sd1', 'Centro', 'CEN')",
            vec![],
            Method::Run,
        ),
        stmt(
            "insert into cajas (id, sede_id, nombre, numero) values ('c1', 'sd1', 'Caja 1', 1)",
            vec![],
            Method::Run,
        ),
        stmt(
            "insert into perfiles (id, nombre, rol, pin_hash) values ('p1', 'Ana', 'cajero', 'x')",
            vec![],
            Method::Run,
        ),
        stmt(
            "insert into sesiones_caja (id, sede_id, caja_id, numero, perfil_apertura_id) values ('s1', 'sd1', 'c1', 1, 'p1')",
            vec![],
            Method::Run,
        ),
        stmt(
            "insert into productos (id, nombre, precio_venta) values ('pr1', 'Alfajor', 80000)",
            vec![],
            Method::Run,
        ),
    ])
    .unwrap();
}

#[test]
fn applies_all_migrations_on_empty_db() {
    let (_dir, db) = migrated();
    let version = db.with_conn(|c| migrations::current_version(c)).unwrap();
    assert_eq!(version, migrations::MIGRATIONS.len() as i64);
    let tables = db
        .query(&stmt(
            "select count(*) from sqlite_master where type in ('table', 'view') and name not like 'sqlite_%'",
            vec![],
            Method::Get,
        ))
        .unwrap();
    assert!(
        tables.rows[0].as_i64().unwrap() >= 20,
        "tablas creadas: {:?}",
        tables.rows
    );
}

#[test]
fn rerun_is_noop_and_backup_only_for_existing_db() {
    let (dir, db) = migrated();
    // Fresh DB: nothing to back up.
    assert!(!dir.path().join("backups").exists());
    let report = db
        .with_conn(|c| migrations::run(c, Some(&dir.path().join("backups")), "test"))
        .unwrap();
    assert!(report.applied.is_empty());
    assert!(report.backup.is_none());
}

const FAKE: &[(&str, &str)] = &[
    ("0000_a", "create table a (id integer primary key, v text);"),
    (
        "0001_b",
        "create table b (id integer primary key); insert into b values (1);",
    ),
    // Fails halfway: the table from its first statement must be rolled back.
    (
        "0002_bad",
        "create table c (id integer); insert into nope values (1);",
    ),
];

#[test]
fn backup_before_upgrading_an_existing_db() {
    let dir = tempfile::tempdir().unwrap();
    let backups = dir.path().join("backups");
    let db = Db::open(&dir.path().join("kiosco.db")).unwrap();
    db.with_conn(|c| migrations::run_with(c, &FAKE[..1], Some(&backups), "1.0.0"))
        .unwrap();
    assert!(!backups.exists(), "base nueva: sin backup");
    db.query(&stmt(
        "insert into a (v) values ('dato')",
        vec![],
        Method::Run,
    ))
    .unwrap();

    let report = db
        .with_conn(|c| migrations::run_with(c, &FAKE[..2], Some(&backups), "1.1.0"))
        .unwrap();
    assert_eq!((report.from_version, report.to_version), (1, 2));
    let backup = report.backup.expect("debe hacer backup");
    assert!(backup.to_string_lossy().contains("kiosco-v1-app1.1.0"));
    // The snapshot is a valid DB with the pre-upgrade data and schema.
    let snap = Connection::open(&backup).unwrap();
    let v: String = snap.query_row("select v from a", [], |r| r.get(0)).unwrap();
    assert_eq!(v, "dato");
    let has_b: i64 = snap
        .query_row(
            "select count(*) from sqlite_master where name = 'b'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(has_b, 0);
}

#[test]
fn failed_migration_rolls_back_and_keeps_version() {
    let dir = tempfile::tempdir().unwrap();
    let db = Db::open(&dir.path().join("kiosco.db")).unwrap();
    let err = db
        .with_conn(|c| migrations::run_with(c, FAKE, None, "test"))
        .unwrap_err();
    assert!(err.to_string().contains("0002_bad"), "{err}");
    let version = db.with_conn(|c| migrations::current_version(c)).unwrap();
    assert_eq!(version, 2, "las migraciones previas quedan aplicadas");
    let c_exists = db
        .query(&stmt(
            "select count(*) from sqlite_master where name = 'c'",
            vec![],
            Method::Get,
        ))
        .unwrap();
    assert_eq!(
        c_exists.rows,
        json!([0]),
        "la migración fallida no deja rastros"
    );
    let fk = db
        .query(&stmt("pragma foreign_keys", vec![], Method::Get))
        .unwrap();
    assert_eq!(fk.rows, json!([1]), "FKs reactivadas tras el error");
}

#[test]
fn rejects_db_newer_than_app() {
    let (_dir, db) = migrated();
    let err = db
        .with_conn(|c| {
            c.pragma_update(None, "user_version", 999)?;
            migrations::run(c, None, "test")
        })
        .unwrap_err();
    assert!(err.to_string().contains("más nueva"));
}

#[test]
fn batch_is_atomic() {
    let (_dir, db) = migrated();
    seed(&db);
    let venta = |id: &str, numero: i64, total: i64| {
        stmt(
            &format!(
                "insert into ventas (id, sede_id, caja_id, sesion_id, perfil_id, numero, subtotal, total) values ('{id}','sd1','c1','s1','p1',{numero},1000,{total})"
            ),
            vec![],
            Method::Run,
        )
    };
    // The first statement is valid on its own (so the test fails for the right reason)...
    db.batch(&[venta("v0", 9, 1000)]).unwrap();
    db.query(&stmt("delete from ventas", vec![], Method::Run))
        .unwrap();
    // ...and the second violates the CHECK (total = subtotal - descuento): nothing persists.
    let err = db.batch(&[venta("v1", 1, 1000), venta("v2", 2, 999)]);
    assert!(err.unwrap_err().to_string().contains("CHECK"));
    let n = db
        .query(&stmt("select count(*) from ventas", vec![], Method::Get))
        .unwrap();
    assert_eq!(n.rows, json!([0]));
}

#[test]
fn enforces_foreign_keys_and_checks() {
    let (_dir, db) = migrated();
    seed(&db);
    let fk = db.query(&stmt(
        "insert into producto_codigos (id, producto_id, codigo) values ('c1', 'no-existe', '779')",
        vec![],
        Method::Run,
    ));
    assert!(fk.is_err(), "FK debe estar activa");
    let motivo = db.query(&stmt(
        "insert into movimientos_stock (id, producto_id, sede_id, tipo, cantidad) values ('m1', 'pr1', 'sd1', 'ajuste', -1000)",
        vec![],
        Method::Run,
    ));
    assert!(motivo.is_err(), "ajuste sin motivo debe fallar");
    let segunda_sesion = db.query(&stmt(
        "insert into sesiones_caja (id, sede_id, caja_id, numero, perfil_apertura_id) values ('s2', 'sd1', 'c1', 2, 'p1')",
        vec![],
        Method::Run,
    ));
    assert!(segunda_sesion.is_err(), "solo una sesión abierta por caja");
}

#[test]
fn params_and_result_shapes_match_drizzle_proxy() {
    let (_dir, db) = migrated();
    seed(&db);
    db.batch(&[
        stmt(
            "insert into movimientos_stock (id, producto_id, sede_id, tipo, cantidad, motivo) values (?, ?, 'sd1', ?, ?, ?)",
            vec![json!("m1"), json!("pr1"), json!("compra"), json!(12_000), Json::Null],
            Method::Run,
        ),
        stmt(
            "insert into movimientos_stock (id, producto_id, sede_id, tipo, cantidad, motivo) values (?, ?, 'sd1', ?, ?, ?)",
            vec![json!("m2"), json!("pr1"), json!("merma"), json!(-250), json!("vencido")],
            Method::Run,
        ),
    ])
    .unwrap();
    let get = db
        .query(&stmt(
            "select producto_id, stock from stock_actual where producto_id = ?",
            vec![json!("pr1")],
            Method::Get,
        ))
        .unwrap();
    assert_eq!(get.rows, json!(["pr1", 11_750]));
    let all = db
        .query(&stmt(
            "select id, cantidad from movimientos_stock order by id",
            vec![],
            Method::All,
        ))
        .unwrap();
    assert_eq!(all.rows, json!([["m1", 12_000], ["m2", -250]]));
    let empty = db
        .query(&stmt(
            "select id from productos where id = ?",
            vec![json!("nada")],
            Method::Get,
        ))
        .unwrap();
    assert_eq!(empty.rows, Json::Null);
    let booleans = db
        .query(&stmt(
            "select ? as a, ? as b, ? as c",
            vec![json!(true), json!(1.5), json!(null)],
            Method::Get,
        ))
        .unwrap();
    assert_eq!(booleans.rows, json!([1, 1.5, null]));
}

#[test]
fn wal_and_foreign_keys_enabled() {
    let (_dir, db) = migrated();
    let mode = db
        .query(&stmt("pragma journal_mode", vec![], Method::Get))
        .unwrap();
    assert_eq!(mode.rows, json!(["wal"]));
    let fk = db
        .query(&stmt("pragma foreign_keys", vec![], Method::Get))
        .unwrap();
    assert_eq!(fk.rows, json!([1]));
}

/// 0005_multisede on a v4 database with data: everything lands in "Sede 1 · Caja 1"
/// (the caja keeps the terminal id), with no FK violations.
#[test]
fn migra_datos_v4_a_multisede() {
    let dir = tempfile::tempdir().unwrap();
    let db = Db::open(&dir.path().join("kiosco.db")).unwrap();
    // 0000..0004 (user_version 5): the schema right before multi-sede.
    let hasta_v4 = &migrations::MIGRATIONS[..5];
    assert_eq!(hasta_v4.last().unwrap().0, "0004_eventos_ajustes_impresion");
    db.with_conn(|c| migrations::run_with(c, hasta_v4, None, "test"))
        .unwrap();
    db.with_conn(|c| Ok(c.execute_batch(include_str!("fixtures/v4_con_datos.sql"))?))
        .unwrap();

    let report = db
        .with_conn(|c| migrations::run(c, Some(&dir.path().join("backups")), "test"))
        .unwrap();
    assert_eq!(report.from_version, 5);
    assert!(report.backup.is_some(), "backup antes de migrar");

    let uno = |sql: &str| -> Json {
        let r = db.query(&stmt(sql, vec![], Method::Get)).unwrap().rows;
        r.as_array().unwrap()[0].clone()
    };
    assert_eq!(uno("select count(*) from sedes"), json!(1));
    assert_eq!(
        uno("select nombre || '|' || codigo || '|' || domicilio from sedes"),
        json!("Sede 1|S01|Av. Siempreviva 742")
    );
    let sede = uno("select id from sedes");
    assert_eq!(uno("select sede_id from cajas where id = 't1'"), sede);
    assert_eq!(
        uno("select caja_id || '|' || sede_id from vinculacion where id = 1"),
        json!(format!("t1|{}", sede.as_str().unwrap()))
    );
    for tabla in [
        "ventas",
        "sesiones_caja",
        "movimientos_caja",
        "movimientos_stock",
        "eventos_seguridad",
    ] {
        assert_eq!(
            uno(&format!(
                "select count(*) from {tabla} where caja_id = 't1' and sede_id = (select id from sedes)"
            )),
            uno(&format!("select count(*) from {tabla}")),
            "{tabla}: todo en Sede 1 · Caja 1"
        );
    }
    assert_eq!(
        uno("select count(*) from compras where sede_id is not null"),
        json!(1)
    );
    assert_eq!(
        uno("select turno_id from eventos_seguridad where id = 'e2'"),
        json!("s1")
    );
    assert_eq!(
        uno("select turno_id from eventos_seguridad where id = 'e1'"),
        Json::Null
    );
    assert_eq!(
        uno("select fallos_consecutivos from pin_estado where caja_id = 't1'"),
        json!(2)
    );
    assert_eq!(
        uno("select count(*) from carrito_actual where caja_id = 't1'"),
        json!(1)
    );
    assert_eq!(
        uno("select ambito from config where clave = 'impresora'"),
        json!("caja")
    );
    assert_eq!(uno("select sede_id from historial_precios"), Json::Null);
    // Products from before multi-sede: not pending review, no creator.
    assert_eq!(
        uno(
            "select revision_pendiente || '|' || coalesce(creado_por, '-') from productos where id = 'pr1'"
        ),
        json!("0|-")
    );
    // Encargados and cajeros (not deleted) assigned to Sede 1; admin needs no rows.
    assert_eq!(
        uno(
            "select group_concat(perfil_id) from (select perfil_id from perfil_sedes order by perfil_id)"
        ),
        json!("caj1,enc1")
    );
    assert_eq!(
        uno("select stock from stock_actual where producto_id = 'pr1'"),
        json!(8000)
    );
    assert_eq!(
        uno("select count(*) from pragma_foreign_key_check"),
        json!(0)
    );
    // The new role is accepted.
    db.query(&stmt(
        "insert into perfiles (id, nombre, rol, pin_hash) values ('d1', 'Dueña', 'duenio', 'h')",
        vec![],
        Method::Run,
    ))
    .unwrap();
}
