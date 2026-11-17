PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_eventos_seguridad` (
	`id` text PRIMARY KEY NOT NULL,
	`terminal_id` text NOT NULL,
	`perfil_id` text,
	`autorizado_por` text,
	`tipo` text NOT NULL,
	`detalle` text DEFAULT '{}' NOT NULL,
	`ocurrido_en` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`terminal_id`) REFERENCES `terminal`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`autorizado_por`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "eventos_seguridad_tipo_chk" CHECK(tipo in ('pin_ok', 'pin_fallido', 'pin_bloqueo', 'item_quitado', 'venta_cancelada', 'precio_modificado', 'descuento_aplicado', 'usuario_alta', 'usuario_rol_cambiado', 'usuario_desactivado', 'usuario_reactivado', 'pin_reseteado', 'ajuste_modificado', 'cajon_abierto_manual', 'ticket_reimpreso'))
);
--> statement-breakpoint
INSERT INTO `__new_eventos_seguridad`("id", "terminal_id", "perfil_id", "autorizado_por", "tipo", "detalle", "ocurrido_en") SELECT "id", "terminal_id", "perfil_id", "autorizado_por", "tipo", "detalle", "ocurrido_en" FROM `eventos_seguridad`;--> statement-breakpoint
DROP TABLE `eventos_seguridad`;--> statement-breakpoint
ALTER TABLE `__new_eventos_seguridad` RENAME TO `eventos_seguridad`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `eventos_seguridad_perfil_idx` ON `eventos_seguridad` (`perfil_id`,`ocurrido_en`);--> statement-breakpoint
CREATE INDEX `eventos_seguridad_tipo_idx` ON `eventos_seguridad` (`tipo`,`ocurrido_en`);