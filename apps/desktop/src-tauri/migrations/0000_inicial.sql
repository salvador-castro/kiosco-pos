CREATE TABLE `arqueos_caja` (
	`id` text PRIMARY KEY NOT NULL,
	`sesion_id` text NOT NULL,
	`medio` text NOT NULL,
	`calculado` integer NOT NULL,
	`declarado` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`sesion_id`) REFERENCES `sesiones_caja`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "arqueos_caja_medio_chk" CHECK(medio in ('efectivo', 'debito', 'credito', 'qr_mp', 'transferencia'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `arqueos_caja_sesion_medio_uq` ON `arqueos_caja` (`sesion_id`,`medio`);--> statement-breakpoint
CREATE TABLE `categorias` (
	`id` text PRIMARY KEY NOT NULL,
	`nombre` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `categorias_nombre_uq` ON `categorias` (lower("nombre")) WHERE "categorias"."deleted_at" is null;--> statement-breakpoint
CREATE TABLE `comercio` (
	`id` text PRIMARY KEY NOT NULL,
	`razon_social` text NOT NULL,
	`cuit` text NOT NULL,
	`condicion_iva` text NOT NULL,
	`domicilio` text,
	`inicio_actividades` text,
	`punto_venta` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "comercio_cuit_chk" CHECK(length("comercio"."cuit") = 11 and "comercio"."cuit" not glob '*[^0-9]*'),
	CONSTRAINT "comercio_condicion_iva_chk" CHECK(condicion_iva in ('monotributo', 'responsable_inscripto'))
);
--> statement-breakpoint
CREATE TABLE `compra_items` (
	`id` text PRIMARY KEY NOT NULL,
	`compra_id` text NOT NULL,
	`producto_id` text NOT NULL,
	`cantidad` integer NOT NULL,
	`costo_unitario` integer NOT NULL,
	`subtotal` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`compra_id`) REFERENCES `compras`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`producto_id`) REFERENCES `productos`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "compra_items_cantidad_chk" CHECK("compra_items"."cantidad" > 0)
);
--> statement-breakpoint
CREATE INDEX `compra_items_compra_idx` ON `compra_items` (`compra_id`);--> statement-breakpoint
CREATE TABLE `compras` (
	`id` text PRIMARY KEY NOT NULL,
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
	FOREIGN KEY (`proveedor_id`) REFERENCES `proveedores`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `config` (
	`clave` text PRIMARY KEY NOT NULL,
	`ambito` text NOT NULL,
	`valor` text NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "config_ambito_chk" CHECK(ambito in ('comercio', 'terminal'))
);
--> statement-breakpoint
CREATE TABLE `eventos_seguridad` (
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
	CONSTRAINT "eventos_seguridad_tipo_chk" CHECK(tipo in ('pin_ok', 'pin_fallido', 'pin_bloqueo', 'item_quitado', 'venta_cancelada', 'precio_modificado', 'descuento_aplicado'))
);
--> statement-breakpoint
CREATE INDEX `eventos_seguridad_perfil_idx` ON `eventos_seguridad` (`perfil_id`,`ocurrido_en`);--> statement-breakpoint
CREATE INDEX `eventos_seguridad_tipo_idx` ON `eventos_seguridad` (`tipo`,`ocurrido_en`);--> statement-breakpoint
CREATE TABLE `historial_precios` (
	`id` text PRIMARY KEY NOT NULL,
	`producto_id` text NOT NULL,
	`precio_anterior` integer,
	`precio_nuevo` integer NOT NULL,
	`costo_anterior` integer,
	`costo_nuevo` integer,
	`perfil_id` text,
	`motivo` text,
	`lote_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`producto_id`) REFERENCES `productos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `historial_precios_producto_idx` ON `historial_precios` (`producto_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `movimientos_caja` (
	`id` text PRIMARY KEY NOT NULL,
	`sesion_id` text NOT NULL,
	`tipo` text NOT NULL,
	`monto` integer NOT NULL,
	`motivo` text NOT NULL,
	`perfil_id` text NOT NULL,
	`autorizado_por` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`sesion_id`) REFERENCES `sesiones_caja`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`autorizado_por`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "movimientos_caja_tipo_chk" CHECK(tipo in ('retiro', 'ingreso')),
	CONSTRAINT "movimientos_caja_monto_chk" CHECK("movimientos_caja"."monto" > 0)
);
--> statement-breakpoint
CREATE INDEX `movimientos_caja_sesion_idx` ON `movimientos_caja` (`sesion_id`);--> statement-breakpoint
CREATE TABLE `movimientos_stock` (
	`id` text PRIMARY KEY NOT NULL,
	`producto_id` text NOT NULL,
	`tipo` text NOT NULL,
	`cantidad` integer NOT NULL,
	`costo_unitario` integer,
	`motivo` text,
	`venta_id` text,
	`compra_id` text,
	`perfil_id` text,
	`terminal_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`producto_id`) REFERENCES `productos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`venta_id`) REFERENCES `ventas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`compra_id`) REFERENCES `compras`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`terminal_id`) REFERENCES `terminal`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "movimientos_stock_tipo_chk" CHECK(tipo in ('compra', 'venta', 'ajuste', 'anulacion', 'merma')),
	CONSTRAINT "movimientos_stock_cantidad_chk" CHECK("movimientos_stock"."cantidad" <> 0),
	CONSTRAINT "movimientos_stock_motivo_chk" CHECK("movimientos_stock"."tipo" not in ('ajuste', 'merma') or length(trim(coalesce("movimientos_stock"."motivo", ''))) > 0)
);
--> statement-breakpoint
CREATE INDEX `movimientos_stock_producto_idx` ON `movimientos_stock` (`producto_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `movimientos_stock_venta_idx` ON `movimientos_stock` (`venta_id`);--> statement-breakpoint
CREATE TABLE `outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`tabla` text NOT NULL,
	`entidad_id` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`intentos` integer DEFAULT 0 NOT NULL,
	`proximo_intento_en` text,
	`ultimo_error` text,
	`enviado_en` text
);
--> statement-breakpoint
CREATE INDEX `outbox_pendientes_idx` ON `outbox` (`created_at`) WHERE "outbox"."enviado_en" is null;--> statement-breakpoint
CREATE TABLE `perfiles` (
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
	CONSTRAINT "perfiles_rol_chk" CHECK(rol in ('admin', 'encargado', 'cajero'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `perfiles_nombre_uq` ON `perfiles` (lower("nombre")) WHERE "perfiles"."deleted_at" is null;--> statement-breakpoint
CREATE TABLE `pin_estado` (
	`terminal_id` text PRIMARY KEY NOT NULL,
	`fallos_consecutivos` integer DEFAULT 0 NOT NULL,
	`bloqueos_consecutivos` integer DEFAULT 0 NOT NULL,
	`bloqueado_hasta` integer,
	`ultimo_intento` integer,
	FOREIGN KEY (`terminal_id`) REFERENCES `terminal`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `producto_codigos` (
	`id` text PRIMARY KEY NOT NULL,
	`producto_id` text NOT NULL,
	`codigo` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`producto_id`) REFERENCES `productos`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `producto_codigos_codigo_uq` ON `producto_codigos` (`codigo`) WHERE "producto_codigos"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `producto_codigos_producto_idx` ON `producto_codigos` (`producto_id`);--> statement-breakpoint
CREATE TABLE `productos` (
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
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`categoria_id`) REFERENCES `categorias`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`proveedor_id`) REFERENCES `proveedores`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "productos_unidad_chk" CHECK(unidad_venta in ('unidad', 'kg')),
	CONSTRAINT "productos_precio_chk" CHECK("productos"."precio_venta" >= 0 and "productos"."costo" >= 0)
);
--> statement-breakpoint
CREATE INDEX `productos_categoria_idx` ON `productos` (`categoria_id`);--> statement-breakpoint
CREATE INDEX `productos_updated_idx` ON `productos` (`updated_at`);--> statement-breakpoint
CREATE TABLE `proveedores` (
	`id` text PRIMARY KEY NOT NULL,
	`nombre` text NOT NULL,
	`cuit` text,
	`telefono` text,
	`email` text,
	`notas` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `proveedores_nombre_uq` ON `proveedores` (lower("nombre")) WHERE "proveedores"."deleted_at" is null;--> statement-breakpoint
CREATE TABLE `sesiones_caja` (
	`id` text PRIMARY KEY NOT NULL,
	`terminal_id` text NOT NULL,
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
	FOREIGN KEY (`terminal_id`) REFERENCES `terminal`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_apertura_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_cierre_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "sesiones_caja_estado_chk" CHECK(estado in ('abierta', 'cerrada'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sesiones_caja_numero_uq` ON `sesiones_caja` (`terminal_id`,`numero`);--> statement-breakpoint
CREATE UNIQUE INDEX `sesiones_caja_abierta_uq` ON `sesiones_caja` (`terminal_id`) WHERE "sesiones_caja"."estado" = 'abierta';--> statement-breakpoint
CREATE TABLE `sync_state` (
	`clave` text PRIMARY KEY NOT NULL,
	`valor` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `terminal` (
	`id` text PRIMARY KEY NOT NULL,
	`nombre` text NOT NULL,
	`numero` integer DEFAULT 1 NOT NULL,
	`version_app` text,
	`ultimo_sync` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `venta_items` (
	`id` text PRIMARY KEY NOT NULL,
	`venta_id` text NOT NULL,
	`producto_id` text,
	`descripcion` text NOT NULL,
	`cantidad` integer NOT NULL,
	`unidad_venta` text NOT NULL,
	`precio_unitario` integer NOT NULL,
	`precio_original` integer,
	`alicuota_iva_bps` integer NOT NULL,
	`descuento` integer DEFAULT 0 NOT NULL,
	`subtotal` integer NOT NULL,
	`orden` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`venta_id`) REFERENCES `ventas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`producto_id`) REFERENCES `productos`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "venta_items_cantidad_chk" CHECK("venta_items"."cantidad" > 0)
);
--> statement-breakpoint
CREATE INDEX `venta_items_venta_idx` ON `venta_items` (`venta_id`);--> statement-breakpoint
CREATE INDEX `venta_items_producto_idx` ON `venta_items` (`producto_id`);--> statement-breakpoint
CREATE TABLE `venta_pagos` (
	`id` text PRIMARY KEY NOT NULL,
	`venta_id` text NOT NULL,
	`medio` text NOT NULL,
	`monto` integer NOT NULL,
	`vuelto` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`venta_id`) REFERENCES `ventas`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "venta_pagos_medio_chk" CHECK(medio in ('efectivo', 'debito', 'credito', 'qr_mp', 'transferencia')),
	CONSTRAINT "venta_pagos_monto_chk" CHECK("venta_pagos"."monto" > 0 and "venta_pagos"."vuelto" >= 0)
);
--> statement-breakpoint
CREATE INDEX `venta_pagos_venta_idx` ON `venta_pagos` (`venta_id`);--> statement-breakpoint
CREATE TABLE `ventas` (
	`id` text PRIMARY KEY NOT NULL,
	`terminal_id` text NOT NULL,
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
	FOREIGN KEY (`terminal_id`) REFERENCES `terminal`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sesion_id`) REFERENCES `sesiones_caja`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`perfil_id`) REFERENCES `perfiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ventas_estado_chk" CHECK(estado in ('completada', 'anulada')),
	CONSTRAINT "ventas_estado_fiscal_chk" CHECK(estado_fiscal in ('no_fiscal', 'pendiente', 'autorizado', 'rechazado')),
	CONSTRAINT "ventas_total_chk" CHECK("ventas"."total" = "ventas"."subtotal" - "ventas"."descuento")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ventas_numero_uq` ON `ventas` (`terminal_id`,`numero`);--> statement-breakpoint
CREATE INDEX `ventas_sesion_idx` ON `ventas` (`sesion_id`);--> statement-breakpoint
CREATE INDEX `ventas_fecha_idx` ON `ventas` (`fecha`);--> statement-breakpoint
CREATE INDEX `ventas_estado_fiscal_idx` ON `ventas` (`estado_fiscal`);--> statement-breakpoint
CREATE VIEW `stock_actual` AS select producto_id, sum(cantidad) as stock from movimientos_stock group by producto_id;