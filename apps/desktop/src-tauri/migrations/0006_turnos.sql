-- Turnos por empleado (Fase 1, bloque 7): sesiones_caja → turnos, sesion_id → turno_id.
-- Hand-written (drizzle-kit can't express the renames + data copy); table definitions are
-- copied from drizzle-kit's output for schema.ts, so the migrated DB is structurally
-- identical to one created from scratch.
--
-- turnos: perfil_apertura_id → perfil_id (owner of the shift), abierta_en/cerrada_en →
-- abierto_en/cerrado_en, estado 'abierta'/'cerrada' → 'abierto'/'cerrado'; new opening
-- (suggested amount, difference + reason) and closing (forced close, cash left) columns.
-- arqueos_caja gets `contado`; movimientos_caja accepts 'retiro_cierre'; eventos_seguridad
-- accepts 'turno_cierre_forzado' and 'retiro_autorizado'.
-- Pending outbox rows are rewritten to the new table / column names (nothing was synced yet).
PRAGMA foreign_keys=OFF;
--> statement-breakpoint
CREATE TABLE `__new_turnos` (
	`id` text PRIMARY KEY NOT NULL,
	`sede_id` text NOT NULL,
	`caja_id` text NOT NULL,
	`numero` integer NOT NULL,
	`perfil_id` text NOT NULL,
	`abierto_en` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`monto_sugerido` integer,
	`monto_inicial` integer DEFAULT 0 NOT NULL,
	`diferencia_apertura` integer DEFAULT 0 NOT NULL,
	`motivo_diferencia_apertura` text,
	`estado` text DEFAULT 'abierto' NOT NULL,
	`cerrado_en` text,
	`perfil_cierre_id` text,
	`cierre_forzado` integer DEFAULT false NOT NULL,
	`autorizado_cierre_por` text,
	`diferencia` integer,
	`efectivo_dejado` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_cierre_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`autorizado_cierre_por`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "turnos_estado_chk" CHECK(estado in ('abierto', 'cerrado')),
	CONSTRAINT "turnos_montos_chk" CHECK("__new_turnos"."monto_inicial" >= 0 and coalesce("__new_turnos"."efectivo_dejado", 0) >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_turnos` (`id`, `sede_id`, `caja_id`, `numero`, `perfil_id`, `abierto_en`, `monto_sugerido`, `monto_inicial`, `diferencia_apertura`, `motivo_diferencia_apertura`, `estado`, `cerrado_en`, `perfil_cierre_id`, `cierre_forzado`, `autorizado_cierre_por`, `diferencia`, `efectivo_dejado`, `created_at`, `updated_at`, `deleted_at`, `version`)
SELECT `id`, `sede_id`, `caja_id`, `numero`, `perfil_apertura_id`, `abierta_en`, NULL, `monto_inicial`, 0, NULL, CASE `estado` WHEN 'cerrada' THEN 'cerrado' ELSE 'abierto' END, `cerrada_en`, `perfil_cierre_id`, 0, NULL, `diferencia`, NULL, `created_at`, `updated_at`, `deleted_at`, `version`
FROM `sesiones_caja`;
--> statement-breakpoint
DROP TABLE `sesiones_caja`;
--> statement-breakpoint
ALTER TABLE `__new_turnos` RENAME TO `turnos`;
--> statement-breakpoint
CREATE UNIQUE INDEX `turnos_numero_uq` ON `turnos` (`caja_id`,`numero`);
--> statement-breakpoint
CREATE UNIQUE INDEX `turnos_abierto_uq` ON `turnos` (`caja_id`) WHERE "turnos"."estado" = 'abierto';
--> statement-breakpoint
CREATE INDEX `turnos_perfil_idx` ON `turnos` (`perfil_id`,`abierto_en`);
--> statement-breakpoint
CREATE INDEX `turnos_caja_abierto_en_idx` ON `turnos` (`caja_id`,`abierto_en`);
--> statement-breakpoint
CREATE TABLE `__new_arqueos_caja` (
	`id` text PRIMARY KEY NOT NULL,
	`turno_id` text NOT NULL,
	`medio` text NOT NULL,
	`calculado` integer NOT NULL,
	`declarado` integer NOT NULL,
	`contado` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`turno_id`) REFERENCES `turnos`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "arqueos_caja_medio_chk" CHECK(medio in ('efectivo', 'debito', 'credito', 'qr_mp', 'transferencia'))
);
--> statement-breakpoint
INSERT INTO `__new_arqueos_caja` (`id`, `turno_id`, `medio`, `calculado`, `declarado`, `contado`, `created_at`)
SELECT `id`, `sesion_id`, `medio`, `calculado`, `declarado`, 1, `created_at` FROM `arqueos_caja`;
--> statement-breakpoint
DROP TABLE `arqueos_caja`;
--> statement-breakpoint
ALTER TABLE `__new_arqueos_caja` RENAME TO `arqueos_caja`;
--> statement-breakpoint
CREATE UNIQUE INDEX `arqueos_caja_turno_medio_uq` ON `arqueos_caja` (`turno_id`,`medio`);
--> statement-breakpoint
CREATE TABLE `__new_movimientos_caja` (
	`id` text PRIMARY KEY NOT NULL,
	`sede_id` text NOT NULL,
	`caja_id` text NOT NULL,
	`turno_id` text NOT NULL,
	`tipo` text NOT NULL,
	`monto` integer NOT NULL,
	`motivo` text NOT NULL,
	`perfil_id` text NOT NULL,
	`autorizado_por` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`turno_id`) REFERENCES `turnos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`autorizado_por`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "movimientos_caja_tipo_chk" CHECK(tipo in ('retiro', 'ingreso', 'retiro_cierre')),
	CONSTRAINT "movimientos_caja_monto_chk" CHECK("__new_movimientos_caja"."monto" > 0)
);
--> statement-breakpoint
INSERT INTO `__new_movimientos_caja` (`id`, `sede_id`, `caja_id`, `turno_id`, `tipo`, `monto`, `motivo`, `perfil_id`, `autorizado_por`, `created_at`)
SELECT `id`, `sede_id`, `caja_id`, `sesion_id`, `tipo`, `monto`, `motivo`, `perfil_id`, `autorizado_por`, `created_at` FROM `movimientos_caja`;
--> statement-breakpoint
DROP TABLE `movimientos_caja`;
--> statement-breakpoint
ALTER TABLE `__new_movimientos_caja` RENAME TO `movimientos_caja`;
--> statement-breakpoint
CREATE INDEX `movimientos_caja_turno_idx` ON `movimientos_caja` (`turno_id`);
--> statement-breakpoint
CREATE TABLE `__new_ventas` (
	`id` text PRIMARY KEY NOT NULL,
	`sede_id` text NOT NULL,
	`caja_id` text NOT NULL,
	`turno_id` text NOT NULL,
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
	FOREIGN KEY (`turno_id`) REFERENCES `turnos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ventas_estado_chk" CHECK(estado in ('completada', 'anulada')),
	CONSTRAINT "ventas_estado_fiscal_chk" CHECK(estado_fiscal in ('no_fiscal', 'pendiente', 'autorizado', 'rechazado')),
	CONSTRAINT "ventas_total_chk" CHECK("__new_ventas"."total" = "__new_ventas"."subtotal" - "__new_ventas"."descuento")
);
--> statement-breakpoint
INSERT INTO `__new_ventas` (`id`, `sede_id`, `caja_id`, `turno_id`, `perfil_id`, `numero`, `fecha`, `subtotal`, `descuento`, `total`, `estado`, `tipo_comprobante`, `punto_venta`, `numero_comprobante`, `cae`, `cae_vencimiento`, `estado_fiscal`, `observaciones_fiscales`, `intentos_fiscales`, `cliente_doc_tipo`, `cliente_doc_nro`, `created_at`, `updated_at`, `deleted_at`, `version`)
SELECT `id`, `sede_id`, `caja_id`, `sesion_id`, `perfil_id`, `numero`, `fecha`, `subtotal`, `descuento`, `total`, `estado`, `tipo_comprobante`, `punto_venta`, `numero_comprobante`, `cae`, `cae_vencimiento`, `estado_fiscal`, `observaciones_fiscales`, `intentos_fiscales`, `cliente_doc_tipo`, `cliente_doc_nro`, `created_at`, `updated_at`, `deleted_at`, `version` FROM `ventas`;
--> statement-breakpoint
DROP TABLE `ventas`;
--> statement-breakpoint
ALTER TABLE `__new_ventas` RENAME TO `ventas`;
--> statement-breakpoint
CREATE UNIQUE INDEX `ventas_numero_uq` ON `ventas` (`caja_id`,`numero`);
--> statement-breakpoint
CREATE INDEX `ventas_sede_fecha_idx` ON `ventas` (`sede_id`,`fecha`);
--> statement-breakpoint
CREATE INDEX `ventas_turno_idx` ON `ventas` (`turno_id`);
--> statement-breakpoint
CREATE INDEX `ventas_fecha_idx` ON `ventas` (`fecha`);
--> statement-breakpoint
CREATE INDEX `ventas_estado_fiscal_idx` ON `ventas` (`estado_fiscal`);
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
	FOREIGN KEY (`turno_id`) REFERENCES `turnos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`autorizado_por`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "eventos_seguridad_tipo_chk" CHECK(tipo in ('pin_ok', 'pin_fallido', 'pin_bloqueo', 'item_quitado', 'venta_cancelada', 'precio_modificado', 'descuento_aplicado', 'usuario_alta', 'usuario_rol_cambiado', 'usuario_desactivado', 'usuario_reactivado', 'pin_reseteado', 'ajuste_modificado', 'cajon_abierto_manual', 'ticket_reimpreso', 'caja_vinculada', 'usuario_sedes_cambiadas', 'producto_revisado', 'turno_cierre_forzado', 'retiro_autorizado'))
);
--> statement-breakpoint
INSERT INTO `__new_eventos_seguridad` (`id`, `sede_id`, `caja_id`, `turno_id`, `perfil_id`, `autorizado_por`, `tipo`, `detalle`, `ocurrido_en`)
SELECT `id`, `sede_id`, `caja_id`, `turno_id`, `perfil_id`, `autorizado_por`, `tipo`, `detalle`, `ocurrido_en` FROM `eventos_seguridad`;
--> statement-breakpoint
DROP TABLE `eventos_seguridad`;
--> statement-breakpoint
ALTER TABLE `__new_eventos_seguridad` RENAME TO `eventos_seguridad`;
--> statement-breakpoint
CREATE INDEX `eventos_seguridad_perfil_idx` ON `eventos_seguridad` (`perfil_id`,`ocurrido_en`);
--> statement-breakpoint
CREATE INDEX `eventos_seguridad_tipo_idx` ON `eventos_seguridad` (`tipo`,`ocurrido_en`);
--> statement-breakpoint
CREATE INDEX `eventos_seguridad_turno_idx` ON `eventos_seguridad` (`turno_id`);
--> statement-breakpoint
-- Outbox: pending rows of the renamed table / columns (payload keys are SQL column names).
UPDATE `outbox` SET `tabla` = 'turnos', `payload` = json_set(
  json_remove(`payload`, '$.perfil_apertura_id', '$.abierta_en', '$.cerrada_en'),
  '$.perfil_id', json_extract(`payload`, '$.perfil_apertura_id'),
  '$.abierto_en', json_extract(`payload`, '$.abierta_en'),
  '$.cerrado_en', json_extract(`payload`, '$.cerrada_en'),
  '$.estado', CASE json_extract(`payload`, '$.estado') WHEN 'cerrada' THEN 'cerrado' ELSE 'abierto' END,
  '$.monto_sugerido', NULL,
  '$.diferencia_apertura', 0,
  '$.motivo_diferencia_apertura', NULL,
  '$.cierre_forzado', json('false'),
  '$.autorizado_cierre_por', NULL,
  '$.efectivo_dejado', NULL
) WHERE `tabla` = 'sesiones_caja';
--> statement-breakpoint
UPDATE `outbox` SET `payload` = json_set(json_remove(`payload`, '$.sesion_id'), '$.turno_id', json_extract(`payload`, '$.sesion_id'))
WHERE `tabla` IN ('ventas', 'arqueos_caja', 'movimientos_caja') AND json_type(`payload`, '$.sesion_id') IS NOT NULL;
--> statement-breakpoint
UPDATE `outbox` SET `payload` = json_set(`payload`, '$.contado', json('true'))
WHERE `tabla` = 'arqueos_caja' AND json_type(`payload`, '$.contado') IS NULL;
--> statement-breakpoint
PRAGMA foreign_keys=ON;
