-- Schema v4 (before multi-sede) with representative data: one terminal, an admin and a
-- cajero, an open cash session, a completed sale with items/payments, stock movements,
-- audit events (one tied to the sale), PIN state, a pending cart snapshot and settings.
-- Used by the 0005_multisede migration tests (Rust runner and Vitest).
INSERT INTO comercio (id, razon_social, domicilio) VALUES ('com1', 'Kiosco Demo', 'Av. Siempreviva 742');
INSERT INTO terminal (id, nombre, numero) VALUES ('t1', 'Caja 1', 1);
INSERT INTO perfiles (id, nombre, rol, pin_hash) VALUES
  ('admin1', 'Diego', 'admin', 'h1'),
  ('caj1', 'Ana', 'cajero', 'h2'),
  ('enc1', 'Beto', 'encargado', 'h3');
INSERT INTO perfiles (id, nombre, rol, pin_hash, deleted_at) VALUES ('caj2', 'Borrado', 'cajero', 'h4', '2026-11-01T00:00:00.000Z');
INSERT INTO productos (id, nombre, precio_venta) VALUES ('pr1', 'Alfajor', 80000);
INSERT INTO historial_precios (id, producto_id, precio_nuevo, perfil_id, motivo) VALUES ('hp1', 'pr1', 80000, 'admin1', 'alta');
INSERT INTO sesiones_caja (id, terminal_id, numero, perfil_apertura_id, monto_inicial) VALUES ('s1', 't1', 1, 'caj1', 500000);
INSERT INTO movimientos_caja (id, sesion_id, tipo, monto, motivo, perfil_id) VALUES ('mc1', 's1', 'retiro', 100000, 'pago proveedor', 'caj1');
INSERT INTO ventas (id, terminal_id, sesion_id, perfil_id, numero, subtotal, total) VALUES ('v1', 't1', 's1', 'caj1', 1, 160000, 160000);
INSERT INTO venta_items (id, venta_id, producto_id, descripcion, cantidad, unidad_venta, precio_unitario, alicuota_iva_bps, subtotal, orden)
  VALUES ('vi1', 'v1', 'pr1', 'Alfajor', 2000, 'unidad', 80000, 2100, 160000, 0);
INSERT INTO venta_pagos (id, venta_id, medio, monto) VALUES ('vp1', 'v1', 'efectivo', 160000);
INSERT INTO compras (id, perfil_id, total) VALUES ('co1', 'admin1', 0);
INSERT INTO movimientos_stock (id, producto_id, tipo, cantidad, motivo, perfil_id, terminal_id) VALUES
  ('ms1', 'pr1', 'ajuste', 10000, 'stock inicial', 'admin1', 't1'),
  ('ms2', 'pr1', 'venta', -2000, NULL, 'caj1', 't1');
INSERT INTO eventos_seguridad (id, terminal_id, perfil_id, tipo, detalle) VALUES
  ('e1', 't1', 'caj1', 'pin_ok', '{}'),
  ('e2', 't1', 'caj1', 'precio_modificado', '{"venta_id":"v1","monto":160000}');
INSERT INTO pin_estado (terminal_id, fallos_consecutivos) VALUES ('t1', 2);
INSERT INTO carrito_actual (terminal_id, perfil_id, carrito) VALUES ('t1', 'caj1', '{"items":[],"descuento":null}');
INSERT INTO config (clave, ambito, valor) VALUES
  ('autobloqueo_min', 'comercio', '10'),
  ('impresora', 'terminal', '"EPSON"');
