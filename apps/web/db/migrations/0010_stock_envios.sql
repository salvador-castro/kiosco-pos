CREATE TYPE "public"."estado_envio" AS ENUM('pendiente', 'recibido', 'anulado');--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_panel" ADD VALUE 'compra_registrada';--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_panel" ADD VALUE 'envio_creado';--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_panel" ADD VALUE 'envio_anulado';--> statement-breakpoint
ALTER TYPE "public"."tipo_movimiento_stock" ADD VALUE 'recepcion';--> statement-breakpoint
CREATE TABLE "compra_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"compra_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"cantidad" integer NOT NULL,
	"costo_unitario" bigint NOT NULL,
	"subtotal" bigint NOT NULL,
	CONSTRAINT "compra_items_cantidad_chk" CHECK ("compra_items"."cantidad" > 0 and "compra_items"."costo_unitario" >= 0)
);
--> statement-breakpoint
CREATE TABLE "compras" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"proveedor_id" uuid,
	"numero_comprobante" text,
	"fecha" date NOT NULL,
	"total" bigint NOT NULL,
	"perfil_id" uuid NOT NULL,
	"notas" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compras_comercio_id_key" UNIQUE("comercio_id","id")
);
--> statement-breakpoint
CREATE TABLE "envio_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"sede_id" uuid NOT NULL,
	"envio_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"cantidad" integer NOT NULL,
	"costo_unitario" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cambio_tx" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "envio_items_cantidad_chk" CHECK ("envio_items"."cantidad" > 0)
);
--> statement-breakpoint
CREATE TABLE "envios" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"sede_id" uuid NOT NULL,
	"numero" integer NOT NULL,
	"compra_id" uuid,
	"estado" "estado_envio" DEFAULT 'pendiente' NOT NULL,
	"notas" text,
	"perfil_id" uuid NOT NULL,
	"recibido_en" timestamp with time zone,
	"recibido_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"cambio_tx" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "envios_comercio_id_key" UNIQUE("comercio_id","id")
);
--> statement-breakpoint
CREATE TABLE "recepciones" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"sede_id" uuid NOT NULL,
	"caja_id" uuid NOT NULL,
	"envio_id" uuid NOT NULL,
	"perfil_id" uuid NOT NULL,
	"notas" text,
	"created_at" timestamp with time zone NOT NULL,
	"cambio_tx" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "recepciones_comercio_id_key" UNIQUE("comercio_id","id")
);
--> statement-breakpoint
ALTER TABLE "movimientos_stock" ADD COLUMN "recepcion_id" uuid;--> statement-breakpoint
ALTER TABLE "compra_items" ADD CONSTRAINT "compra_items_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compra_items" ADD CONSTRAINT "compra_items_compra_fk" FOREIGN KEY ("comercio_id","compra_id") REFERENCES "public"."compras"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compra_items" ADD CONSTRAINT "compra_items_producto_fk" FOREIGN KEY ("comercio_id","producto_id") REFERENCES "public"."productos"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compras" ADD CONSTRAINT "compras_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compras" ADD CONSTRAINT "compras_proveedor_fk" FOREIGN KEY ("comercio_id","proveedor_id") REFERENCES "public"."proveedores"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compras" ADD CONSTRAINT "compras_perfil_fk" FOREIGN KEY ("comercio_id","perfil_id") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envio_items" ADD CONSTRAINT "envio_items_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envio_items" ADD CONSTRAINT "envio_items_envio_fk" FOREIGN KEY ("comercio_id","envio_id") REFERENCES "public"."envios"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envio_items" ADD CONSTRAINT "envio_items_producto_fk" FOREIGN KEY ("comercio_id","producto_id") REFERENCES "public"."productos"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envio_items" ADD CONSTRAINT "envio_items_sede_fk" FOREIGN KEY ("comercio_id","sede_id") REFERENCES "public"."sedes"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envios" ADD CONSTRAINT "envios_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envios" ADD CONSTRAINT "envios_sede_fk" FOREIGN KEY ("comercio_id","sede_id") REFERENCES "public"."sedes"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envios" ADD CONSTRAINT "envios_compra_fk" FOREIGN KEY ("comercio_id","compra_id") REFERENCES "public"."compras"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envios" ADD CONSTRAINT "envios_perfil_fk" FOREIGN KEY ("comercio_id","perfil_id") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envios" ADD CONSTRAINT "envios_recibido_por_fk" FOREIGN KEY ("comercio_id","recibido_por") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recepciones" ADD CONSTRAINT "recepciones_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recepciones" ADD CONSTRAINT "recepciones_envio_fk" FOREIGN KEY ("comercio_id","envio_id") REFERENCES "public"."envios"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recepciones" ADD CONSTRAINT "recepciones_sede_fk" FOREIGN KEY ("comercio_id","sede_id") REFERENCES "public"."sedes"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recepciones" ADD CONSTRAINT "recepciones_caja_fk" FOREIGN KEY ("comercio_id","caja_id") REFERENCES "public"."cajas"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recepciones" ADD CONSTRAINT "recepciones_perfil_fk" FOREIGN KEY ("comercio_id","perfil_id") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "compra_items_compra_idx" ON "compra_items" USING btree ("compra_id");--> statement-breakpoint
CREATE INDEX "compras_comercio_fecha_idx" ON "compras" USING btree ("comercio_id","fecha" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "envio_items_envio_idx" ON "envio_items" USING btree ("envio_id");--> statement-breakpoint
CREATE INDEX "envio_items_sede_cambio_idx" ON "envio_items" USING btree ("comercio_id","sede_id","cambio_tx");--> statement-breakpoint
CREATE UNIQUE INDEX "envios_numero_key" ON "envios" USING btree ("comercio_id","numero");--> statement-breakpoint
CREATE INDEX "envios_sede_cambio_idx" ON "envios" USING btree ("comercio_id","sede_id","cambio_tx");--> statement-breakpoint
CREATE UNIQUE INDEX "recepciones_envio_key" ON "recepciones" USING btree ("envio_id");--> statement-breakpoint
CREATE INDEX "recepciones_sede_cambio_idx" ON "recepciones" USING btree ("comercio_id","sede_id","cambio_tx");--> statement-breakpoint
ALTER TABLE "movimientos_stock" ADD CONSTRAINT "movimientos_stock_compra_fk" FOREIGN KEY ("comercio_id","compra_id") REFERENCES "public"."compras"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_stock" ADD CONSTRAINT "movimientos_stock_recepcion_fk" FOREIGN KEY ("comercio_id","recepcion_id") REFERENCES "public"."recepciones"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_stock" ADD CONSTRAINT "movimientos_stock_recepcion_chk" CHECK (("movimientos_stock"."tipo"::text = 'recepcion') = ("movimientos_stock"."recepcion_id" is not null));