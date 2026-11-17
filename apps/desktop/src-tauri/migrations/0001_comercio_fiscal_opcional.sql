PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_comercio` (
	`id` text PRIMARY KEY NOT NULL,
	`razon_social` text NOT NULL,
	`cuit` text,
	`condicion_iva` text,
	`domicilio` text,
	`inicio_actividades` text,
	`punto_venta` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "comercio_cuit_chk" CHECK("__new_comercio"."cuit" is null or (length("__new_comercio"."cuit") = 11 and "__new_comercio"."cuit" not glob '*[^0-9]*')),
	CONSTRAINT "comercio_condicion_iva_chk" CHECK(condicion_iva in ('monotributo', 'responsable_inscripto'))
);
--> statement-breakpoint
INSERT INTO `__new_comercio`("id", "razon_social", "cuit", "condicion_iva", "domicilio", "inicio_actividades", "punto_venta", "created_at", "updated_at", "deleted_at", "version") SELECT "id", "razon_social", "cuit", "condicion_iva", "domicilio", "inicio_actividades", "punto_venta", "created_at", "updated_at", "deleted_at", "version" FROM `comercio`;--> statement-breakpoint
DROP TABLE `comercio`;--> statement-breakpoint
ALTER TABLE `__new_comercio` RENAME TO `comercio`;--> statement-breakpoint
PRAGMA foreign_keys=ON;