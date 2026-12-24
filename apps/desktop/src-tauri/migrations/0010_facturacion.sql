CREATE TABLE `comprobantes` (
	`id` text PRIMARY KEY NOT NULL,
	`sede_id` text NOT NULL,
	`caja_id` text NOT NULL,
	`venta_id` text NOT NULL,
	`asociado_id` text,
	`ambiente` text NOT NULL,
	`cuit` text NOT NULL,
	`punto_venta` integer NOT NULL,
	`tipo` integer NOT NULL,
	`numero` integer,
	`fecha` text,
	`total` integer NOT NULL,
	`neto` integer NOT NULL,
	`iva` integer NOT NULL,
	`alicuotas` text NOT NULL,
	`estado` text NOT NULL,
	`cae` text,
	`cae_vencimiento` text,
	`observaciones` text,
	`autorizado_en` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `comprobantes_venta_idx` ON `comprobantes` (`venta_id`);--> statement-breakpoint
CREATE TABLE `impresiones_fiscales` (
	`venta_id` text NOT NULL,
	`clase` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`impreso_en` text,
	PRIMARY KEY(`venta_id`, `clase`),
	CONSTRAINT "impresiones_fiscales_clase_chk" CHECK(clase in ('factura', 'nota_credito'))
);
--> statement-breakpoint
ALTER TABLE `sedes` ADD `facturacion_desde` text;