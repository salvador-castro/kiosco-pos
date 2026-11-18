-- Schema v6 (after multi-sede, before turnos) with representative data: a closed cash
-- session with its count and a withdrawal, an open one with a sale, audit events tied to
-- both, and pending outbox rows (payload keys = SQL column names) for every renamed table.
-- Used by the 0006_turnos migration test.
INSERT INTO sedes (id, nombre, codigo) VALUES ('sd1', 'Medrano', 'MED');
INSERT INTO cajas (id, sede_id, nombre, numero) VALUES ('c1', 'sd1', 'Caja 1', 1);
INSERT INTO perfiles (id, nombre, rol, pin_hash) VALUES
  ('admin1', 'Diego', 'admin', 'h1'),
  ('caj1', 'Ana', 'cajero', 'h2');
INSERT INTO sesiones_caja (id, sede_id, caja_id, numero, perfil_apertura_id, perfil_cierre_id, abierta_en, cerrada_en, monto_inicial, diferencia, estado) VALUES
  ('s0', 'sd1', 'c1', 1, 'admin1', 'admin1', '2026-11-17T11:00:00.000Z', '2026-11-17T15:00:00.000Z', 100000, -500, 'cerrada'),
  ('s1', 'sd1', 'c1', 2, 'caj1', NULL, '2026-11-18T11:00:00.000Z', NULL, 200000, NULL, 'abierta');
INSERT INTO arqueos_caja (id, sesion_id, medio, calculado, declarado) VALUES ('aq1', 's0', 'efectivo', 150000, 149500);
INSERT INTO movimientos_caja (id, sede_id, caja_id, sesion_id, tipo, monto, motivo, perfil_id) VALUES
  ('mc1', 'sd1', 'c1', 's0', 'retiro', 50000, 'pago proveedor', 'admin1');
INSERT INTO ventas (id, sede_id, caja_id, sesion_id, perfil_id, numero, subtotal, total) VALUES
  ('v1', 'sd1', 'c1', 's1', 'caj1', 1, 160000, 160000);
INSERT INTO eventos_seguridad (id, sede_id, caja_id, turno_id, perfil_id, tipo, detalle) VALUES
  ('e1', 'sd1', 'c1', NULL, 'caj1', 'pin_ok', '{}'),
  ('e2', 'sd1', 'c1', 's1', 'caj1', 'precio_modificado', '{"venta_id":"v1","monto":160000}'),
  ('e3', 'sd1', 'c1', 's0', 'admin1', 'cajon_abierto_manual', '{}');
INSERT INTO outbox (id, tabla, entidad_id, payload) VALUES
  ('o1', 'sesiones_caja', 's1', '{"id":"s1","sede_id":"sd1","caja_id":"c1","numero":2,"perfil_apertura_id":"caj1","perfil_cierre_id":null,"abierta_en":"2026-11-18T11:00:00.000Z","cerrada_en":null,"monto_inicial":200000,"diferencia":null,"estado":"abierta","version":1}'),
  ('o2', 'ventas', 'v1', '{"id":"v1","sede_id":"sd1","caja_id":"c1","sesion_id":"s1","perfil_id":"caj1","numero":1,"subtotal":160000,"total":160000}'),
  ('o3', 'arqueos_caja', 'aq1', '{"id":"aq1","sesion_id":"s0","medio":"efectivo","calculado":150000,"declarado":149500}'),
  ('o4', 'movimientos_caja', 'mc1', '{"id":"mc1","sede_id":"sd1","caja_id":"c1","sesion_id":"s0","tipo":"retiro","monto":50000,"motivo":"pago proveedor","perfil_id":"admin1"}'),
  ('o5', 'eventos_seguridad', 'e2', '{"id":"e2","turno_id":"s1","tipo":"precio_modificado"}');
