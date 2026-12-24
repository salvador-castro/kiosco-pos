CREATE TABLE `envio_items` (
	`id` text PRIMARY KEY NOT NULL,
	`sede_id` text NOT NULL,
	`envio_id` text NOT NULL,
	`producto_id` text NOT NULL,
	`cantidad` integer NOT NULL,
	`costo_unitario` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`envio_id`) REFERENCES `envios`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`producto_id`) REFERENCES `productos`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "envio_items_cantidad_chk" CHECK("envio_items"."cantidad" > 0)
);
--> statement-breakpoint
CREATE INDEX `envio_items_envio_idx` ON `envio_items` (`envio_id`);--> statement-breakpoint
CREATE TABLE `envios` (
	`id` text PRIMARY KEY NOT NULL,
	`sede_id` text NOT NULL,
	`numero` integer NOT NULL,
	`compra_id` text,
	`estado` text DEFAULT 'pendiente' NOT NULL,
	`notas` text,
	`perfil_id` text NOT NULL,
	`recibido_en` text,
	`recibido_por` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "envios_estado_chk" CHECK(estado in ('pendiente', 'recibido', 'anulado'))
);
--> statement-breakpoint
CREATE INDEX `envios_sede_estado_idx` ON `envios` (`sede_id`,`estado`);--> statement-breakpoint
CREATE TABLE `recepciones` (
	`id` text PRIMARY KEY NOT NULL,
	`envio_id` text NOT NULL,
	`sede_id` text NOT NULL,
	`caja_id` text NOT NULL,
	`perfil_id` text NOT NULL,
	`notas` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`envio_id`) REFERENCES `envios`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recepciones_envio_uq` ON `recepciones` (`envio_id`);--> statement-breakpoint
-- The view reads movimientos_stock, which is rebuilt below.
DROP VIEW `stock_actual`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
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
	`recepcion_id` text,
	`perfil_id` text,
	`caja_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`producto_id`) REFERENCES `productos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`venta_id`) REFERENCES `ventas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`compra_id`) REFERENCES `compras`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recepcion_id`) REFERENCES `recepciones`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "movimientos_stock_tipo_chk" CHECK(tipo in ('compra', 'venta', 'ajuste', 'anulacion', 'merma', 'recepcion')),
	CONSTRAINT "movimientos_stock_cantidad_chk" CHECK("__new_movimientos_stock"."cantidad" <> 0),
	CONSTRAINT "movimientos_stock_motivo_chk" CHECK("__new_movimientos_stock"."tipo" not in ('ajuste', 'merma') or length(trim(coalesce("__new_movimientos_stock"."motivo", ''))) > 0)
);
--> statement-breakpoint
INSERT INTO `__new_movimientos_stock`("id", "producto_id", "sede_id", "tipo", "cantidad", "costo_unitario", "motivo", "venta_id", "compra_id", "recepcion_id", "perfil_id", "caja_id", "created_at") SELECT "id", "producto_id", "sede_id", "tipo", "cantidad", "costo_unitario", "motivo", "venta_id", "compra_id", NULL, "perfil_id", "caja_id", "created_at" FROM `movimientos_stock`;--> statement-breakpoint
DROP TABLE `movimientos_stock`;--> statement-breakpoint
ALTER TABLE `__new_movimientos_stock` RENAME TO `movimientos_stock`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `movimientos_stock_producto_idx` ON `movimientos_stock` (`producto_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `movimientos_stock_venta_idx` ON `movimientos_stock` (`venta_id`);--> statement-breakpoint
CREATE INDEX `movimientos_stock_sede_producto_idx` ON `movimientos_stock` (`sede_id`,`producto_id`);--> statement-breakpoint
CREATE VIEW `stock_actual` AS select producto_id, sede_id, sum(cantidad) as stock from movimientos_stock group by producto_id, sede_id;
