-- Multi-sede (Fase 1, bloque 6): comercio → sedes → cajas, terminal → caja, rol dueño.
-- Hand-written (drizzle-kit can't express the data backfill); table definitions are
-- copied from drizzle-kit's output for schema.ts, so the snapshot stays consistent.
-- Existing data goes to "Sede 1" (S01); the caja keeps the old terminal id.
PRAGMA foreign_keys=OFF;
--> statement-breakpoint
DROP VIEW `stock_actual`;
--> statement-breakpoint
CREATE TABLE `sedes` (
	`id` text PRIMARY KEY NOT NULL,
	`nombre` text NOT NULL,
	`codigo` text NOT NULL,
	`domicilio` text,
	`activa` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL
);;
--> statement-breakpoint
CREATE UNIQUE INDEX `sedes_nombre_uq` ON `sedes` (lower("nombre")) WHERE "sedes"."deleted_at" is null;;
--> statement-breakpoint
CREATE UNIQUE INDEX `sedes_codigo_uq` ON `sedes` (`codigo`) WHERE "sedes"."deleted_at" is null;;
--> statement-breakpoint
INSERT INTO `sedes` (`id`, `nombre`, `codigo`, `domicilio`, `activa`, `created_at`, `updated_at`, `deleted_at`, `version`) SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))), 'Sede 1', 'S01', (SELECT `domicilio` FROM `comercio` LIMIT 1), 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL, 1 WHERE EXISTS (SELECT 1 FROM `terminal`);
--> statement-breakpoint
CREATE TABLE `__new_perfiles` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`nombre` text NOT NULL,
	`rol` text NOT NULL,
	`pin_hash` text NOT NULL,
	`activo` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "perfiles_rol_chk" CHECK(rol in ('admin', 'duenio', 'encargado', 'cajero'))
);;
--> statement-breakpoint
INSERT INTO `__new_perfiles` (`id`, `user_id`, `nombre`, `rol`, `pin_hash`, `activo`, `created_at`, `updated_at`, `deleted_at`, `version`) SELECT `id`, `user_id`, `nombre`, `rol`, `pin_hash`, `activo`, `created_at`, `updated_at`, `deleted_at`, `version` FROM `perfiles`;
--> statement-breakpoint
DROP TABLE `perfiles`;
--> statement-breakpoint
ALTER TABLE `__new_perfiles` RENAME TO `perfiles`;
--> statement-breakpoint
CREATE UNIQUE INDEX `perfiles_nombre_uq` ON `perfiles` (lower("nombre")) WHERE "perfiles"."deleted_at" is null;;
--> statement-breakpoint
CREATE TABLE `__new_cajas` (
	`id` text PRIMARY KEY NOT NULL,
	`sede_id` text NOT NULL,
	`nombre` text NOT NULL,
	`numero` integer NOT NULL,
	`version_app` text,
	`ultimo_sync` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action
);;
--> statement-breakpoint
INSERT INTO `__new_cajas` (`id`, `sede_id`, `nombre`, `numero`, `version_app`, `ultimo_sync`, `created_at`, `updated_at`, `deleted_at`, `version`) SELECT `id`, (SELECT `id` FROM `sedes` LIMIT 1), `nombre`, `numero`, `version_app`, `ultimo_sync`, `created_at`, `updated_at`, `deleted_at`, `version` FROM `terminal`;
--> statement-breakpoint
DROP TABLE `terminal`;
--> statement-breakpoint
ALTER TABLE `__new_cajas` RENAME TO `cajas`;
--> statement-breakpoint
CREATE UNIQUE INDEX `cajas_nombre_uq` ON `cajas` (`sede_id`,lower("nombre")) WHERE "cajas"."deleted_at" is null;;
--> statement-breakpoint
CREATE UNIQUE INDEX `cajas_numero_uq` ON `cajas` (`sede_id`,`numero`) WHERE "cajas"."deleted_at" is null;;
--> statement-breakpoint
CREATE TABLE `__new_productos` (
	`id` text PRIMARY KEY NOT NULL,
	`nombre` text NOT NULL,
	`categoria_id` text,
	`proveedor_id` text,
	`unidad_venta` text DEFAULT 'unidad' NOT NULL,
	`costo` integer DEFAULT 0 NOT NULL,
	`margen_bps` integer,
	`precio_venta` integer NOT NULL,
	`alicuota_iva_bps` integer DEFAULT 2100 NOT NULL,
	`stock_minimo` integer DEFAULT 0 NOT NULL,
	`controla_stock` integer DEFAULT true NOT NULL,
	`activo` integer DEFAULT true NOT NULL,
	`creado_por` text,
	`revision_pendiente` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`categoria_id`) REFERENCES `categorias`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`proveedor_id`) REFERENCES `proveedores`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`creado_por`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "productos_unidad_chk" CHECK(unidad_venta in ('unidad', 'kg')),
	CONSTRAINT "productos_precio_chk" CHECK("__new_productos"."precio_venta" >= 0 and "__new_productos"."costo" >= 0)
);;
--> statement-breakpoint
INSERT INTO `__new_productos` (`id`, `nombre`, `categoria_id`, `proveedor_id`, `unidad_venta`, `costo`, `margen_bps`, `precio_venta`, `alicuota_iva_bps`, `stock_minimo`, `controla_stock`, `activo`, `creado_por`, `revision_pendiente`, `created_at`, `updated_at`, `deleted_at`, `version`) SELECT `id`, `nombre`, `categoria_id`, `proveedor_id`, `unidad_venta`, `costo`, `margen_bps`, `precio_venta`, `alicuota_iva_bps`, `stock_minimo`, `controla_stock`, `activo`, NULL, 0, `created_at`, `updated_at`, `deleted_at`, `version` FROM `productos`;
--> statement-breakpoint
DROP TABLE `productos`;
--> statement-breakpoint
ALTER TABLE `__new_productos` RENAME TO `productos`;
--> statement-breakpoint
CREATE INDEX `productos_categoria_idx` ON `productos` (`categoria_id`);;
--> statement-breakpoint
CREATE INDEX `productos_updated_idx` ON `productos` (`updated_at`);;
--> statement-breakpoint
CREATE INDEX `productos_revision_idx` ON `productos` (`revision_pendiente`) WHERE "productos"."revision_pendiente" = 1;;
--> statement-breakpoint
CREATE TABLE `__new_historial_precios` (
	`id` text PRIMARY KEY NOT NULL,
	`producto_id` text NOT NULL,
	`sede_id` text,
	`precio_anterior` integer,
	`precio_nuevo` integer NOT NULL,
	`costo_anterior` integer,
	`costo_nuevo` integer,
	`perfil_id` text,
	`motivo` text,
	`lote_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`producto_id`) REFERENCES `productos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action
);;
--> statement-breakpoint
INSERT INTO `__new_historial_precios` (`id`, `producto_id`, `sede_id`, `precio_anterior`, `precio_nuevo`, `costo_anterior`, `costo_nuevo`, `perfil_id`, `motivo`, `lote_id`, `created_at`) SELECT `id`, `producto_id`, NULL, `precio_anterior`, `precio_nuevo`, `costo_anterior`, `costo_nuevo`, `perfil_id`, `motivo`, `lote_id`, `created_at` FROM `historial_precios`;
--> statement-breakpoint
DROP TABLE `historial_precios`;
--> statement-breakpoint
ALTER TABLE `__new_historial_precios` RENAME TO `historial_precios`;
--> statement-breakpoint
CREATE INDEX `historial_precios_producto_idx` ON `historial_precios` (`producto_id`,`created_at`);;
--> statement-breakpoint
CREATE TABLE `__new_sesiones_caja` (
	`id` text PRIMARY KEY NOT NULL,
	`sede_id` text NOT NULL,
	`caja_id` text NOT NULL,
	`numero` integer NOT NULL,
	`perfil_apertura_id` text NOT NULL,
	`perfil_cierre_id` text,
	`abierta_en` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`cerrada_en` text,
	`monto_inicial` integer DEFAULT 0 NOT NULL,
	`diferencia` integer,
	`estado` text DEFAULT 'abierta' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_apertura_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_cierre_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "sesiones_caja_estado_chk" CHECK(estado in ('abierta', 'cerrada'))
);;
--> statement-breakpoint
INSERT INTO `__new_sesiones_caja` (`id`, `sede_id`, `caja_id`, `numero`, `perfil_apertura_id`, `perfil_cierre_id`, `abierta_en`, `cerrada_en`, `monto_inicial`, `diferencia`, `estado`, `created_at`, `updated_at`, `deleted_at`, `version`) SELECT `id`, (SELECT `id` FROM `sedes` LIMIT 1), `terminal_id`, `numero`, `perfil_apertura_id`, `perfil_cierre_id`, `abierta_en`, `cerrada_en`, `monto_inicial`, `diferencia`, `estado`, `created_at`, `updated_at`, `deleted_at`, `version` FROM `sesiones_caja`;
--> statement-breakpoint
DROP TABLE `sesiones_caja`;
--> statement-breakpoint
ALTER TABLE `__new_sesiones_caja` RENAME TO `sesiones_caja`;
--> statement-breakpoint
CREATE UNIQUE INDEX `sesiones_caja_numero_uq` ON `sesiones_caja` (`caja_id`,`numero`);;
--> statement-breakpoint
CREATE UNIQUE INDEX `sesiones_caja_abierta_uq` ON `sesiones_caja` (`caja_id`) WHERE "sesiones_caja"."estado" = 'abierta';;
--> statement-breakpoint
CREATE TABLE `__new_movimientos_caja` (
	`id` text PRIMARY KEY NOT NULL,
	`sede_id` text NOT NULL,
	`caja_id` text NOT NULL,
	`sesion_id` text NOT NULL,
	`tipo` text NOT NULL,
	`monto` integer NOT NULL,
	`motivo` text NOT NULL,
	`perfil_id` text NOT NULL,
	`autorizado_por` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sesion_id`) REFERENCES `sesiones_caja`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`autorizado_por`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "movimientos_caja_tipo_chk" CHECK(tipo in ('retiro', 'ingreso')),
	CONSTRAINT "movimientos_caja_monto_chk" CHECK("__new_movimientos_caja"."monto" > 0)
);;
--> statement-breakpoint
INSERT INTO `__new_movimientos_caja` (`id`, `sede_id`, `caja_id`, `sesion_id`, `tipo`, `monto`, `motivo`, `perfil_id`, `autorizado_por`, `created_at`) SELECT `id`, (SELECT `id` FROM `sedes` LIMIT 1), (SELECT s.`caja_id` FROM `sesiones_caja` s WHERE s.`id` = `movimientos_caja`.`sesion_id`), `sesion_id`, `tipo`, `monto`, `motivo`, `perfil_id`, `autorizado_por`, `created_at` FROM `movimientos_caja`;
--> statement-breakpoint
DROP TABLE `movimientos_caja`;
--> statement-breakpoint
ALTER TABLE `__new_movimientos_caja` RENAME TO `movimientos_caja`;
--> statement-breakpoint
CREATE INDEX `movimientos_caja_sesion_idx` ON `movimientos_caja` (`sesion_id`);;
--> statement-breakpoint
CREATE TABLE `__new_ventas` (
	`id` text PRIMARY KEY NOT NULL,
	`sede_id` text NOT NULL,
	`caja_id` text NOT NULL,
	`sesion_id` text NOT NULL,
	`perfil_id` text NOT NULL,
	`numero` integer NOT NULL,
	`fecha` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`subtotal` integer NOT NULL,
	`descuento` integer DEFAULT 0 NOT NULL,
	`total` integer NOT NULL,
	`estado` text DEFAULT 'completada' NOT NULL,
	`tipo_comprobante` integer,
	`punto_venta` integer,
	`numero_comprobante` integer,
	`cae` text,
	`cae_vencimiento` text,
	`estado_fiscal` text DEFAULT 'no_fiscal' NOT NULL,
	`observaciones_fiscales` text,
	`intentos_fiscales` integer DEFAULT 0 NOT NULL,
	`cliente_doc_tipo` integer,
	`cliente_doc_nro` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sesion_id`) REFERENCES `sesiones_caja`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ventas_estado_chk" CHECK(estado in ('completada', 'anulada')),
	CONSTRAINT "ventas_estado_fiscal_chk" CHECK(estado_fiscal in ('no_fiscal', 'pendiente', 'autorizado', 'rechazado')),
	CONSTRAINT "ventas_total_chk" CHECK("__new_ventas"."total" = "__new_ventas"."subtotal" - "__new_ventas"."descuento")
);;
--> statement-breakpoint
INSERT INTO `__new_ventas` (`id`, `sede_id`, `caja_id`, `sesion_id`, `perfil_id`, `numero`, `fecha`, `subtotal`, `descuento`, `total`, `estado`, `tipo_comprobante`, `punto_venta`, `numero_comprobante`, `cae`, `cae_vencimiento`, `estado_fiscal`, `observaciones_fiscales`, `intentos_fiscales`, `cliente_doc_tipo`, `cliente_doc_nro`, `created_at`, `updated_at`, `deleted_at`, `version`) SELECT `id`, (SELECT `id` FROM `sedes` LIMIT 1), `terminal_id`, `sesion_id`, `perfil_id`, `numero`, `fecha`, `subtotal`, `descuento`, `total`, `estado`, `tipo_comprobante`, `punto_venta`, `numero_comprobante`, `cae`, `cae_vencimiento`, `estado_fiscal`, `observaciones_fiscales`, `intentos_fiscales`, `cliente_doc_tipo`, `cliente_doc_nro`, `created_at`, `updated_at`, `deleted_at`, `version` FROM `ventas`;
--> statement-breakpoint
DROP TABLE `ventas`;
--> statement-breakpoint
ALTER TABLE `__new_ventas` RENAME TO `ventas`;
--> statement-breakpoint
CREATE UNIQUE INDEX `ventas_numero_uq` ON `ventas` (`caja_id`,`numero`);;
--> statement-breakpoint
CREATE INDEX `ventas_sede_fecha_idx` ON `ventas` (`sede_id`,`fecha`);;
--> statement-breakpoint
CREATE INDEX `ventas_sesion_idx` ON `ventas` (`sesion_id`);;
--> statement-breakpoint
CREATE INDEX `ventas_fecha_idx` ON `ventas` (`fecha`);;
--> statement-breakpoint
CREATE INDEX `ventas_estado_fiscal_idx` ON `ventas` (`estado_fiscal`);;
--> statement-breakpoint
CREATE TABLE `__new_compras` (
	`id` text PRIMARY KEY NOT NULL,
	`sede_id` text NOT NULL,
	`proveedor_id` text,
	`numero_comprobante` text,
	`fecha` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`perfil_id` text NOT NULL,
	`notas` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`proveedor_id`) REFERENCES `proveedores`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action
);;
--> statement-breakpoint
INSERT INTO `__new_compras` (`id`, `sede_id`, `proveedor_id`, `numero_comprobante`, `fecha`, `total`, `perfil_id`, `notas`, `created_at`, `updated_at`, `deleted_at`, `version`) SELECT `id`, (SELECT `id` FROM `sedes` LIMIT 1), `proveedor_id`, `numero_comprobante`, `fecha`, `total`, `perfil_id`, `notas`, `created_at`, `updated_at`, `deleted_at`, `version` FROM `compras`;
--> statement-breakpoint
DROP TABLE `compras`;
--> statement-breakpoint
ALTER TABLE `__new_compras` RENAME TO `compras`;
--> statement-breakpoint
CREATE TABLE `__new_movimientos_stock` (
	`id` text PRIMARY KEY NOT NULL,
	`producto_id` text NOT NULL,
	`sede_id` text NOT NULL,
	`tipo` text NOT NULL,
	`cantidad` integer NOT NULL,
	`costo_unitario` integer,
	`motivo` text,
	`venta_id` text,
	`compra_id` text,
	`perfil_id` text,
	`caja_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`producto_id`) REFERENCES `productos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`venta_id`) REFERENCES `ventas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`compra_id`) REFERENCES `compras`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "movimientos_stock_tipo_chk" CHECK(tipo in ('compra', 'venta', 'ajuste', 'anulacion', 'merma')),
	CONSTRAINT "movimientos_stock_cantidad_chk" CHECK("__new_movimientos_stock"."cantidad" <> 0),
	CONSTRAINT "movimientos_stock_motivo_chk" CHECK("__new_movimientos_stock"."tipo" not in ('ajuste', 'merma') or length(trim(coalesce("__new_movimientos_stock"."motivo", ''))) > 0)
);;
--> statement-breakpoint
INSERT INTO `__new_movimientos_stock` (`id`, `producto_id`, `sede_id`, `tipo`, `cantidad`, `costo_unitario`, `motivo`, `venta_id`, `compra_id`, `perfil_id`, `caja_id`, `created_at`) SELECT `id`, `producto_id`, (SELECT `id` FROM `sedes` LIMIT 1), `tipo`, `cantidad`, `costo_unitario`, `motivo`, `venta_id`, `compra_id`, `perfil_id`, `terminal_id`, `created_at` FROM `movimientos_stock`;
--> statement-breakpoint
DROP TABLE `movimientos_stock`;
--> statement-breakpoint
ALTER TABLE `__new_movimientos_stock` RENAME TO `movimientos_stock`;
--> statement-breakpoint
CREATE INDEX `movimientos_stock_producto_idx` ON `movimientos_stock` (`producto_id`,`created_at`);;
--> statement-breakpoint
CREATE INDEX `movimientos_stock_venta_idx` ON `movimientos_stock` (`venta_id`);;
--> statement-breakpoint
CREATE INDEX `movimientos_stock_sede_producto_idx` ON `movimientos_stock` (`sede_id`,`producto_id`);;
--> statement-breakpoint
CREATE TABLE `__new_eventos_seguridad` (
	`id` text PRIMARY KEY NOT NULL,
	`sede_id` text NOT NULL,
	`caja_id` text NOT NULL,
	`turno_id` text,
	`perfil_id` text,
	`autorizado_por` text,
	`tipo` text NOT NULL,
	`detalle` text DEFAULT '{}' NOT NULL,
	`ocurrido_en` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`turno_id`) REFERENCES `sesiones_caja`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`autorizado_por`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "eventos_seguridad_tipo_chk" CHECK(tipo in ('pin_ok', 'pin_fallido', 'pin_bloqueo', 'item_quitado', 'venta_cancelada', 'precio_modificado', 'descuento_aplicado', 'usuario_alta', 'usuario_rol_cambiado', 'usuario_desactivado', 'usuario_reactivado', 'pin_reseteado', 'ajuste_modificado', 'cajon_abierto_manual', 'ticket_reimpreso', 'caja_vinculada', 'usuario_sedes_cambiadas', 'producto_revisado'))
);;
--> statement-breakpoint
INSERT INTO `__new_eventos_seguridad` (`id`, `sede_id`, `caja_id`, `turno_id`, `perfil_id`, `autorizado_por`, `tipo`, `detalle`, `ocurrido_en`) SELECT `id`, (SELECT `id` FROM `sedes` LIMIT 1), `terminal_id`, (SELECT v.`sesion_id` FROM `ventas` v WHERE v.`id` = json_extract(`eventos_seguridad`.`detalle`, '$.venta_id')), `perfil_id`, `autorizado_por`, `tipo`, `detalle`, `ocurrido_en` FROM `eventos_seguridad`;
--> statement-breakpoint
DROP TABLE `eventos_seguridad`;
--> statement-breakpoint
ALTER TABLE `__new_eventos_seguridad` RENAME TO `eventos_seguridad`;
--> statement-breakpoint
CREATE INDEX `eventos_seguridad_perfil_idx` ON `eventos_seguridad` (`perfil_id`,`ocurrido_en`);;
--> statement-breakpoint
CREATE INDEX `eventos_seguridad_tipo_idx` ON `eventos_seguridad` (`tipo`,`ocurrido_en`);;
--> statement-breakpoint
CREATE INDEX `eventos_seguridad_turno_idx` ON `eventos_seguridad` (`turno_id`);;
--> statement-breakpoint
CREATE TABLE `__new_pin_estado` (
	`caja_id` text PRIMARY KEY NOT NULL,
	`fallos_consecutivos` integer DEFAULT 0 NOT NULL,
	`bloqueos_consecutivos` integer DEFAULT 0 NOT NULL,
	`bloqueado_hasta` integer,
	`ultimo_intento` integer,
	FOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action
);;
--> statement-breakpoint
INSERT INTO `__new_pin_estado` (`caja_id`, `fallos_consecutivos`, `bloqueos_consecutivos`, `bloqueado_hasta`, `ultimo_intento`) SELECT `terminal_id`, `fallos_consecutivos`, `bloqueos_consecutivos`, `bloqueado_hasta`, `ultimo_intento` FROM `pin_estado`;
--> statement-breakpoint
DROP TABLE `pin_estado`;
--> statement-breakpoint
ALTER TABLE `__new_pin_estado` RENAME TO `pin_estado`;
--> statement-breakpoint
CREATE TABLE `__new_carrito_actual` (
	`caja_id` text PRIMARY KEY NOT NULL,
	`perfil_id` text NOT NULL,
	`carrito` text NOT NULL,
	`cancelado_en` text,
	`actualizado_en` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action
);;
--> statement-breakpoint
INSERT INTO `__new_carrito_actual` (`caja_id`, `perfil_id`, `carrito`, `cancelado_en`, `actualizado_en`) SELECT `terminal_id`, `perfil_id`, `carrito`, `cancelado_en`, `actualizado_en` FROM `carrito_actual`;
--> statement-breakpoint
DROP TABLE `carrito_actual`;
--> statement-breakpoint
ALTER TABLE `__new_carrito_actual` RENAME TO `carrito_actual`;
--> statement-breakpoint
CREATE TABLE `__new_config` (
	`clave` text PRIMARY KEY NOT NULL,
	`ambito` text NOT NULL,
	`valor` text NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "config_ambito_chk" CHECK(ambito in ('comercio', 'caja'))
);;
--> statement-breakpoint
INSERT INTO `__new_config` (`clave`, `ambito`, `valor`, `updated_at`) SELECT `clave`, CASE `ambito` WHEN 'terminal' THEN 'caja' ELSE `ambito` END, `valor`, `updated_at` FROM `config`;
--> statement-breakpoint
DROP TABLE `config`;
--> statement-breakpoint
ALTER TABLE `__new_config` RENAME TO `config`;
--> statement-breakpoint
CREATE TABLE `perfil_sedes` (
	`id` text PRIMARY KEY NOT NULL,
	`perfil_id` text NOT NULL,
	`sede_id` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action
);;
--> statement-breakpoint
CREATE UNIQUE INDEX `perfil_sedes_uq` ON `perfil_sedes` (`perfil_id`,`sede_id`) WHERE "perfil_sedes"."deleted_at" is null;;
--> statement-breakpoint
CREATE INDEX `perfil_sedes_sede_idx` ON `perfil_sedes` (`sede_id`);;
--> statement-breakpoint
CREATE TABLE `producto_sede` (
	`id` text PRIMARY KEY NOT NULL,
	`producto_id` text NOT NULL,
	`sede_id` text NOT NULL,
	`habilitado` integer DEFAULT true NOT NULL,
	`precio_venta` integer,
	`stock_minimo` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`producto_id`) REFERENCES `productos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "producto_sede_valores_chk" CHECK(("producto_sede"."precio_venta" is null or "producto_sede"."precio_venta" >= 0) and ("producto_sede"."stock_minimo" is null or "producto_sede"."stock_minimo" >= 0))
);;
--> statement-breakpoint
CREATE UNIQUE INDEX `producto_sede_uq` ON `producto_sede` (`producto_id`,`sede_id`) WHERE "producto_sede"."deleted_at" is null;;
--> statement-breakpoint
CREATE INDEX `producto_sede_sede_idx` ON `producto_sede` (`sede_id`);;
--> statement-breakpoint
CREATE TABLE `vinculacion` (
	`id` integer PRIMARY KEY NOT NULL,
	`caja_id` text NOT NULL,
	`sede_id` text NOT NULL,
	`vinculada_en` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`perfil_id` text,
	FOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "vinculacion_unica_chk" CHECK("vinculacion"."id" = 1)
);;
--> statement-breakpoint
INSERT INTO `perfil_sedes` (`id`, `perfil_id`, `sede_id`, `created_at`, `updated_at`, `deleted_at`, `version`) SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))), p.`id`, (SELECT `id` FROM `sedes` LIMIT 1), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL, 1 FROM `perfiles` p WHERE p.`rol` IN ('encargado', 'cajero') AND p.`deleted_at` IS NULL AND EXISTS (SELECT 1 FROM `sedes`);
--> statement-breakpoint
INSERT INTO `vinculacion` (`id`, `caja_id`, `sede_id`, `vinculada_en`, `perfil_id`) SELECT 1, c.`id`, c.`sede_id`, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL FROM `cajas` c ORDER BY c.`created_at` LIMIT 1;
--> statement-breakpoint
CREATE VIEW `stock_actual` AS select producto_id, sede_id, sum(cantidad) as stock from movimientos_stock group by producto_id, sede_id;;
--> statement-breakpoint
PRAGMA foreign_keys=ON;
