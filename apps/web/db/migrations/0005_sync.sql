-- Composite keys (comercio_id, id) of existing tables first: the composite FKs below need them.
ALTER TABLE "cajas" ADD CONSTRAINT "cajas_comercio_id_key" UNIQUE("comercio_id","id");--> statement-breakpoint
ALTER TABLE "perfiles" ADD CONSTRAINT "perfiles_comercio_id_key" UNIQUE("comercio_id","id");--> statement-breakpoint
ALTER TABLE "sedes" ADD CONSTRAINT "sedes_comercio_id_key" UNIQUE("comercio_id","id");--> statement-breakpoint
CREATE TYPE "public"."estado_fiscal" AS ENUM('no_fiscal', 'pendiente', 'autorizado', 'rechazado');--> statement-breakpoint
CREATE TYPE "public"."estado_turno" AS ENUM('abierto', 'cerrado');--> statement-breakpoint
CREATE TYPE "public"."estado_venta" AS ENUM('completada', 'anulada');--> statement-breakpoint
CREATE TYPE "public"."medio_pago" AS ENUM('efectivo', 'debito', 'credito', 'qr_mp', 'transferencia');--> statement-breakpoint
CREATE TYPE "public"."tipo_movimiento_caja" AS ENUM('retiro', 'ingreso', 'retiro_cierre');--> statement-breakpoint
CREATE TYPE "public"."tipo_movimiento_stock" AS ENUM('compra', 'venta', 'ajuste', 'anulacion', 'merma');--> statement-breakpoint
CREATE TYPE "public"."unidad_venta" AS ENUM('unidad', 'kg');--> statement-breakpoint
CREATE TABLE "arqueos_caja" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"turno_id" uuid NOT NULL,
	"medio" "medio_pago" NOT NULL,
	"calculado" bigint NOT NULL,
	"declarado" bigint NOT NULL,
	"contado" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "categorias" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comercio_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"cambio_tx" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "categorias_comercio_id_key" UNIQUE("comercio_id","id"),
	CONSTRAINT "categorias_nombre_chk" CHECK (length(trim(nombre)) > 0)
);
--> statement-breakpoint
CREATE TABLE "config" (
	"comercio_id" uuid NOT NULL,
	"clave" text NOT NULL,
	"valor" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cambio_tx" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "config_comercio_id_clave_pk" PRIMARY KEY("comercio_id","clave")
);
--> statement-breakpoint
CREATE TABLE "historial_precios" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"sede_id" uuid,
	"precio_anterior" bigint,
	"precio_nuevo" bigint NOT NULL,
	"costo_anterior" bigint,
	"costo_nuevo" bigint,
	"perfil_id" uuid,
	"motivo" text,
	"lote_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"cambio_tx" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "movimientos_caja" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"sede_id" uuid NOT NULL,
	"caja_id" uuid NOT NULL,
	"turno_id" uuid NOT NULL,
	"tipo" "tipo_movimiento_caja" NOT NULL,
	"monto" bigint NOT NULL,
	"motivo" text NOT NULL,
	"perfil_id" uuid NOT NULL,
	"autorizado_por" uuid,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "movimientos_caja_monto_chk" CHECK ("movimientos_caja"."monto" > 0)
);
--> statement-breakpoint
CREATE TABLE "movimientos_stock" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"sede_id" uuid NOT NULL,
	"tipo" "tipo_movimiento_stock" NOT NULL,
	"cantidad" integer NOT NULL,
	"costo_unitario" bigint,
	"motivo" text,
	"venta_id" uuid,
	"compra_id" uuid,
	"perfil_id" uuid,
	"caja_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"cambio_tx" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "movimientos_stock_cantidad_chk" CHECK ("movimientos_stock"."cantidad" <> 0),
	CONSTRAINT "movimientos_stock_motivo_chk" CHECK ("movimientos_stock"."tipo" not in ('ajuste', 'merma') or length(trim(coalesce("movimientos_stock"."motivo", ''))) > 0)
);
--> statement-breakpoint
CREATE TABLE "producto_codigos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comercio_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"cambio_tx" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "producto_codigos_codigo_chk" CHECK (length(trim(codigo)) > 0)
);
--> statement-breakpoint
CREATE TABLE "producto_sede" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comercio_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"sede_id" uuid NOT NULL,
	"habilitado" boolean DEFAULT true NOT NULL,
	"precio_venta" bigint,
	"stock_minimo" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"cambio_tx" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "producto_sede_valores_chk" CHECK (("producto_sede"."precio_venta" is null or "producto_sede"."precio_venta" >= 0) and ("producto_sede"."stock_minimo" is null or "producto_sede"."stock_minimo" >= 0))
);
--> statement-breakpoint
CREATE TABLE "productos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comercio_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"categoria_id" uuid,
	"proveedor_id" uuid,
	"unidad_venta" "unidad_venta" DEFAULT 'unidad' NOT NULL,
	"costo" bigint DEFAULT 0 NOT NULL,
	"margen_bps" integer,
	"precio_venta" bigint NOT NULL,
	"alicuota_iva_bps" integer DEFAULT 2100 NOT NULL,
	"stock_minimo" integer DEFAULT 0 NOT NULL,
	"controla_stock" boolean DEFAULT true NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"creado_por" uuid,
	"revision_pendiente" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"cambio_tx" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "productos_comercio_id_key" UNIQUE("comercio_id","id"),
	CONSTRAINT "productos_nombre_chk" CHECK (length(trim(nombre)) > 0),
	CONSTRAINT "productos_precio_chk" CHECK ("productos"."precio_venta" >= 0 and "productos"."costo" >= 0)
);
--> statement-breakpoint
CREATE TABLE "proveedores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comercio_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"cuit" text,
	"telefono" text,
	"email" text,
	"notas" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"cambio_tx" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "proveedores_comercio_id_key" UNIQUE("comercio_id","id"),
	CONSTRAINT "proveedores_nombre_chk" CHECK (length(trim(nombre)) > 0)
);
--> statement-breakpoint
CREATE TABLE "turnos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"sede_id" uuid NOT NULL,
	"caja_id" uuid NOT NULL,
	"numero" integer NOT NULL,
	"perfil_id" uuid NOT NULL,
	"abierto_en" timestamp with time zone NOT NULL,
	"monto_sugerido" bigint,
	"monto_inicial" bigint DEFAULT 0 NOT NULL,
	"diferencia_apertura" bigint DEFAULT 0 NOT NULL,
	"motivo_diferencia_apertura" text,
	"estado" "estado_turno" DEFAULT 'abierto' NOT NULL,
	"cerrado_en" timestamp with time zone,
	"perfil_cierre_id" uuid,
	"cierre_forzado" boolean DEFAULT false NOT NULL,
	"autorizado_cierre_por" uuid,
	"diferencia" bigint,
	"efectivo_dejado" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "turnos_comercio_id_key" UNIQUE("comercio_id","id")
);
--> statement-breakpoint
CREATE TABLE "venta_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"venta_id" uuid NOT NULL,
	"producto_id" uuid,
	"descripcion" text NOT NULL,
	"cantidad" integer NOT NULL,
	"unidad_venta" "unidad_venta" NOT NULL,
	"precio_unitario" bigint NOT NULL,
	"precio_original" bigint,
	"alicuota_iva_bps" integer NOT NULL,
	"descuento" bigint DEFAULT 0 NOT NULL,
	"subtotal" bigint NOT NULL,
	"orden" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "venta_items_cantidad_chk" CHECK ("venta_items"."cantidad" > 0)
);
--> statement-breakpoint
CREATE TABLE "venta_pagos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"venta_id" uuid NOT NULL,
	"medio" "medio_pago" NOT NULL,
	"monto" bigint NOT NULL,
	"vuelto" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "venta_pagos_monto_chk" CHECK ("venta_pagos"."monto" > 0 and "venta_pagos"."vuelto" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ventas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"sede_id" uuid NOT NULL,
	"caja_id" uuid NOT NULL,
	"turno_id" uuid NOT NULL,
	"perfil_id" uuid NOT NULL,
	"numero" integer NOT NULL,
	"fecha" timestamp with time zone NOT NULL,
	"subtotal" bigint NOT NULL,
	"descuento" bigint DEFAULT 0 NOT NULL,
	"total" bigint NOT NULL,
	"estado" "estado_venta" DEFAULT 'completada' NOT NULL,
	"tipo_comprobante" integer,
	"punto_venta" integer,
	"numero_comprobante" bigint,
	"cae" text,
	"cae_vencimiento" date,
	"estado_fiscal" "estado_fiscal" DEFAULT 'no_fiscal' NOT NULL,
	"observaciones_fiscales" text,
	"intentos_fiscales" integer DEFAULT 0 NOT NULL,
	"cliente_doc_tipo" integer,
	"cliente_doc_nro" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "ventas_comercio_id_key" UNIQUE("comercio_id","id"),
	CONSTRAINT "ventas_total_chk" CHECK ("ventas"."total" = "ventas"."subtotal" - "ventas"."descuento")
);
--> statement-breakpoint
ALTER TABLE "cajas" ADD COLUMN "cambio_tx" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "comercios" ADD COLUMN "cambio_tx" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "perfil_sedes" ADD COLUMN "cambio_tx" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "perfiles" ADD COLUMN "cambio_tx" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sedes" ADD COLUMN "cambio_tx" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "arqueos_caja" ADD CONSTRAINT "arqueos_caja_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arqueos_caja" ADD CONSTRAINT "arqueos_caja_turno_fk" FOREIGN KEY ("comercio_id","turno_id") REFERENCES "public"."turnos"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categorias" ADD CONSTRAINT "categorias_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "config" ADD CONSTRAINT "config_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "historial_precios" ADD CONSTRAINT "historial_precios_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "historial_precios" ADD CONSTRAINT "historial_precios_producto_fk" FOREIGN KEY ("comercio_id","producto_id") REFERENCES "public"."productos"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "historial_precios" ADD CONSTRAINT "historial_precios_sede_fk" FOREIGN KEY ("comercio_id","sede_id") REFERENCES "public"."sedes"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "historial_precios" ADD CONSTRAINT "historial_precios_perfil_fk" FOREIGN KEY ("comercio_id","perfil_id") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_caja" ADD CONSTRAINT "movimientos_caja_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_caja" ADD CONSTRAINT "movimientos_caja_sede_fk" FOREIGN KEY ("comercio_id","sede_id") REFERENCES "public"."sedes"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_caja" ADD CONSTRAINT "movimientos_caja_caja_fk" FOREIGN KEY ("comercio_id","caja_id") REFERENCES "public"."cajas"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_caja" ADD CONSTRAINT "movimientos_caja_turno_fk" FOREIGN KEY ("comercio_id","turno_id") REFERENCES "public"."turnos"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_caja" ADD CONSTRAINT "movimientos_caja_perfil_fk" FOREIGN KEY ("comercio_id","perfil_id") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_caja" ADD CONSTRAINT "movimientos_caja_autorizado_fk" FOREIGN KEY ("comercio_id","autorizado_por") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_stock" ADD CONSTRAINT "movimientos_stock_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_stock" ADD CONSTRAINT "movimientos_stock_producto_fk" FOREIGN KEY ("comercio_id","producto_id") REFERENCES "public"."productos"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_stock" ADD CONSTRAINT "movimientos_stock_sede_fk" FOREIGN KEY ("comercio_id","sede_id") REFERENCES "public"."sedes"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_stock" ADD CONSTRAINT "movimientos_stock_venta_fk" FOREIGN KEY ("comercio_id","venta_id") REFERENCES "public"."ventas"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_stock" ADD CONSTRAINT "movimientos_stock_perfil_fk" FOREIGN KEY ("comercio_id","perfil_id") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_stock" ADD CONSTRAINT "movimientos_stock_caja_fk" FOREIGN KEY ("comercio_id","caja_id") REFERENCES "public"."cajas"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "producto_codigos" ADD CONSTRAINT "producto_codigos_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "producto_codigos" ADD CONSTRAINT "producto_codigos_producto_fk" FOREIGN KEY ("comercio_id","producto_id") REFERENCES "public"."productos"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "producto_sede" ADD CONSTRAINT "producto_sede_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "producto_sede" ADD CONSTRAINT "producto_sede_producto_fk" FOREIGN KEY ("comercio_id","producto_id") REFERENCES "public"."productos"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "producto_sede" ADD CONSTRAINT "producto_sede_sede_fk" FOREIGN KEY ("comercio_id","sede_id") REFERENCES "public"."sedes"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "productos" ADD CONSTRAINT "productos_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "productos" ADD CONSTRAINT "productos_categoria_fk" FOREIGN KEY ("comercio_id","categoria_id") REFERENCES "public"."categorias"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "productos" ADD CONSTRAINT "productos_proveedor_fk" FOREIGN KEY ("comercio_id","proveedor_id") REFERENCES "public"."proveedores"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "productos" ADD CONSTRAINT "productos_creado_por_fk" FOREIGN KEY ("comercio_id","creado_por") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proveedores" ADD CONSTRAINT "proveedores_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "turnos" ADD CONSTRAINT "turnos_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "turnos" ADD CONSTRAINT "turnos_sede_fk" FOREIGN KEY ("comercio_id","sede_id") REFERENCES "public"."sedes"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "turnos" ADD CONSTRAINT "turnos_caja_fk" FOREIGN KEY ("comercio_id","caja_id") REFERENCES "public"."cajas"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "turnos" ADD CONSTRAINT "turnos_perfil_fk" FOREIGN KEY ("comercio_id","perfil_id") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "turnos" ADD CONSTRAINT "turnos_perfil_cierre_fk" FOREIGN KEY ("comercio_id","perfil_cierre_id") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "turnos" ADD CONSTRAINT "turnos_autorizado_fk" FOREIGN KEY ("comercio_id","autorizado_cierre_por") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venta_items" ADD CONSTRAINT "venta_items_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venta_items" ADD CONSTRAINT "venta_items_venta_fk" FOREIGN KEY ("comercio_id","venta_id") REFERENCES "public"."ventas"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venta_items" ADD CONSTRAINT "venta_items_producto_fk" FOREIGN KEY ("comercio_id","producto_id") REFERENCES "public"."productos"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venta_pagos" ADD CONSTRAINT "venta_pagos_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venta_pagos" ADD CONSTRAINT "venta_pagos_venta_fk" FOREIGN KEY ("comercio_id","venta_id") REFERENCES "public"."ventas"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_sede_fk" FOREIGN KEY ("comercio_id","sede_id") REFERENCES "public"."sedes"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_caja_fk" FOREIGN KEY ("comercio_id","caja_id") REFERENCES "public"."cajas"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_turno_fk" FOREIGN KEY ("comercio_id","turno_id") REFERENCES "public"."turnos"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_perfil_fk" FOREIGN KEY ("comercio_id","perfil_id") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "arqueos_caja_turno_medio_key" ON "arqueos_caja" USING btree ("turno_id","medio");--> statement-breakpoint
CREATE UNIQUE INDEX "categorias_nombre_key" ON "categorias" USING btree ("comercio_id",lower("nombre")) WHERE "categorias"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "categorias_comercio_cambio_idx" ON "categorias" USING btree ("comercio_id","cambio_tx");--> statement-breakpoint
CREATE INDEX "config_comercio_cambio_idx" ON "config" USING btree ("comercio_id","cambio_tx");--> statement-breakpoint
CREATE INDEX "historial_precios_producto_idx" ON "historial_precios" USING btree ("producto_id","created_at");--> statement-breakpoint
CREATE INDEX "historial_precios_comercio_cambio_idx" ON "historial_precios" USING btree ("comercio_id","cambio_tx");--> statement-breakpoint
CREATE INDEX "movimientos_caja_turno_idx" ON "movimientos_caja" USING btree ("turno_id");--> statement-breakpoint
CREATE INDEX "movimientos_stock_sede_cambio_idx" ON "movimientos_stock" USING btree ("comercio_id","sede_id","cambio_tx");--> statement-breakpoint
CREATE INDEX "movimientos_stock_producto_idx" ON "movimientos_stock" USING btree ("comercio_id","sede_id","producto_id");--> statement-breakpoint
CREATE UNIQUE INDEX "producto_codigos_codigo_key" ON "producto_codigos" USING btree ("comercio_id","codigo") WHERE "producto_codigos"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "producto_codigos_comercio_cambio_idx" ON "producto_codigos" USING btree ("comercio_id","cambio_tx");--> statement-breakpoint
CREATE UNIQUE INDEX "producto_sede_key" ON "producto_sede" USING btree ("producto_id","sede_id") WHERE "producto_sede"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "producto_sede_comercio_cambio_idx" ON "producto_sede" USING btree ("comercio_id","cambio_tx");--> statement-breakpoint
CREATE INDEX "productos_comercio_cambio_idx" ON "productos" USING btree ("comercio_id","cambio_tx");--> statement-breakpoint
CREATE UNIQUE INDEX "proveedores_nombre_key" ON "proveedores" USING btree ("comercio_id",lower("nombre")) WHERE "proveedores"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "proveedores_comercio_cambio_idx" ON "proveedores" USING btree ("comercio_id","cambio_tx");--> statement-breakpoint
CREATE UNIQUE INDEX "turnos_numero_key" ON "turnos" USING btree ("caja_id","numero");--> statement-breakpoint
CREATE INDEX "turnos_comercio_sede_idx" ON "turnos" USING btree ("comercio_id","sede_id","abierto_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "venta_items_venta_idx" ON "venta_items" USING btree ("venta_id");--> statement-breakpoint
CREATE INDEX "venta_items_producto_idx" ON "venta_items" USING btree ("producto_id");--> statement-breakpoint
CREATE INDEX "venta_pagos_venta_idx" ON "venta_pagos" USING btree ("venta_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ventas_numero_key" ON "ventas" USING btree ("caja_id","numero");--> statement-breakpoint
CREATE INDEX "ventas_comercio_fecha_idx" ON "ventas" USING btree ("comercio_id","fecha" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "ventas_sede_fecha_idx" ON "ventas" USING btree ("comercio_id","sede_id","fecha" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "ventas_turno_idx" ON "ventas" USING btree ("turno_id");--> statement-breakpoint
ALTER TABLE "cajas" ADD CONSTRAINT "cajas_sede_fk" FOREIGN KEY ("comercio_id","sede_id") REFERENCES "public"."sedes"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_seguridad" ADD CONSTRAINT "eventos_seguridad_turno_fk" FOREIGN KEY ("comercio_id","turno_id") REFERENCES "public"."turnos"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "perfil_sedes" ADD CONSTRAINT "perfil_sedes_perfil_fk" FOREIGN KEY ("comercio_id","perfil_id") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "perfil_sedes" ADD CONSTRAINT "perfil_sedes_sede_fk" FOREIGN KEY ("comercio_id","sede_id") REFERENCES "public"."sedes"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cajas_comercio_cambio_idx" ON "cajas" USING btree ("comercio_id","cambio_tx");--> statement-breakpoint
CREATE INDEX "perfil_sedes_comercio_cambio_idx" ON "perfil_sedes" USING btree ("comercio_id","cambio_tx");--> statement-breakpoint
CREATE INDEX "perfiles_comercio_cambio_idx" ON "perfiles" USING btree ("comercio_id","cambio_tx");--> statement-breakpoint
CREATE INDEX "sedes_comercio_cambio_idx" ON "sedes" USING btree ("comercio_id","cambio_tx");
