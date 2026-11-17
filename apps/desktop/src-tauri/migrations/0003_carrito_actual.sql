CREATE TABLE `carrito_actual` (
	`terminal_id` text PRIMARY KEY NOT NULL,
	`perfil_id` text NOT NULL,
	`carrito` text NOT NULL,
	`cancelado_en` text,
	`actualizado_en` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`terminal_id`) REFERENCES `terminal`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action
);
