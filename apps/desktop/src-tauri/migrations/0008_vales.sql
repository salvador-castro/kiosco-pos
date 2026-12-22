CREATE TABLE `cobros_vale` (
	`id` text PRIMARY KEY NOT NULL,
	`vale_id` text NOT NULL,
	`sede_id` text NOT NULL,
	`caja_id` text NOT NULL,
	`turno_id` text,
	`perfil_id` text NOT NULL,
	`medio` text NOT NULL,
	`monto` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`vale_id`) REFERENCES `vales`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`turno_id`) REFERENCES `turnos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "cobros_vale_medio_chk" CHECK(medio in ('efectivo', 'debito', 'credito', 'qr_mp', 'transferencia', 'vale')),
	CONSTRAINT "cobros_vale_monto_chk" CHECK("cobros_vale"."monto" > 0 and "cobros_vale"."medio" <> 'vale')
);
--> statement-breakpoint
CREATE INDEX `cobros_vale_vale_idx` ON `cobros_vale` (`vale_id`);--> statement-breakpoint
CREATE INDEX `cobros_vale_turno_idx` ON `cobros_vale` (`turno_id`);--> statement-breakpoint
CREATE TABLE `vales` (
	`id` text PRIMARY KEY NOT NULL,
	`venta_id` text NOT NULL,
	`numero` text NOT NULL,
	`sede_id` text NOT NULL,
	`caja_id` text NOT NULL,
	`perfil_id` text NOT NULL,
	`monto` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`sede_id`) REFERENCES `sedes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "vales_monto_chk" CHECK("vales"."monto" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `vales_venta_uq` ON `vales` (`venta_id`);--> statement-breakpoint
CREATE INDEX `vales_created_idx` ON `vales` (`created_at`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_arqueos_caja` (
	`id` text PRIMARY KEY NOT NULL,
	`turno_id` text NOT NULL,
	`medio` text NOT NULL,
	`calculado` integer NOT NULL,
	`declarado` integer NOT NULL,
	`contado` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`turno_id`) REFERENCES `turnos`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "arqueos_caja_medio_chk" CHECK(medio in ('efectivo', 'debito', 'credito', 'qr_mp', 'transferencia', 'vale'))
);
--> statement-breakpoint
INSERT INTO `__new_arqueos_caja`("id", "turno_id", "medio", "calculado", "declarado", "contado", "created_at") SELECT "id", "turno_id", "medio", "calculado", "declarado", "contado", "created_at" FROM `arqueos_caja`;--> statement-breakpoint
DROP TABLE `arqueos_caja`;--> statement-breakpoint
ALTER TABLE `__new_arqueos_caja` RENAME TO `arqueos_caja`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `arqueos_caja_turno_medio_uq` ON `arqueos_caja` (`turno_id`,`medio`);--> statement-breakpoint
CREATE TABLE `__new_venta_pagos` (
	`id` text PRIMARY KEY NOT NULL,
	`venta_id` text NOT NULL,
	`medio` text NOT NULL,
	`monto` integer NOT NULL,
	`vuelto` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`venta_id`) REFERENCES `ventas`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "venta_pagos_medio_chk" CHECK(medio in ('efectivo', 'debito', 'credito', 'qr_mp', 'transferencia', 'vale')),
	CONSTRAINT "venta_pagos_monto_chk" CHECK("__new_venta_pagos"."monto" > 0 and "__new_venta_pagos"."vuelto" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_venta_pagos`("id", "venta_id", "medio", "monto", "vuelto", "created_at") SELECT "id", "venta_id", "medio", "monto", "vuelto", "created_at" FROM `venta_pagos`;--> statement-breakpoint
DROP TABLE `venta_pagos`;--> statement-breakpoint
ALTER TABLE `__new_venta_pagos` RENAME TO `venta_pagos`;--> statement-breakpoint
CREATE INDEX `venta_pagos_venta_idx` ON `venta_pagos` (`venta_id`);