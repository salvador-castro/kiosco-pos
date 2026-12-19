-- Datos fiscales por sede (razón social, CUIT, condición IVA, inicio de actividades,
-- punto de venta ARCA). Hand-edited: the copy only lists the columns the old table has.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_sedes` (
	`id` text PRIMARY KEY NOT NULL,
	`nombre` text NOT NULL,
	`codigo` text NOT NULL,
	`domicilio` text,
	`activa` integer DEFAULT true NOT NULL,
	`razon_social` text,
	`cuit` text,
	`condicion_iva` text,
	`inicio_actividades` text,
	`punto_venta` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "sedes_cuit_chk" CHECK("__new_sedes"."cuit" is null or (length("__new_sedes"."cuit") = 11 and "__new_sedes"."cuit" not glob '*[^0-9]*')),
	CONSTRAINT "sedes_condicion_iva_chk" CHECK(condicion_iva in ('monotributo', 'responsable_inscripto')),
	CONSTRAINT "sedes_punto_venta_chk" CHECK("__new_sedes"."punto_venta" is null or "__new_sedes"."punto_venta" between 1 and 99998)
);
--> statement-breakpoint
INSERT INTO `__new_sedes`("id", "nombre", "codigo", "domicilio", "activa", "created_at", "updated_at", "deleted_at", "version") SELECT "id", "nombre", "codigo", "domicilio", "activa", "created_at", "updated_at", "deleted_at", "version" FROM `sedes`;--> statement-breakpoint
DROP TABLE `sedes`;--> statement-breakpoint
ALTER TABLE `__new_sedes` RENAME TO `sedes`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `sedes_nombre_uq` ON `sedes` (lower("nombre")) WHERE "sedes"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX `sedes_codigo_uq` ON `sedes` (`codigo`) WHERE "sedes"."deleted_at" is null;