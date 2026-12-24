CREATE TYPE "public"."estado_comprobante" AS ENUM('pendiente', 'en_proceso', 'autorizado', 'rechazado');--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_panel" ADD VALUE 'arca_certificado_cargado';--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_panel" ADD VALUE 'arca_facturacion_cambiada';--> statement-breakpoint
CREATE TABLE "arca_certificados" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comercio_id" uuid NOT NULL,
	"cuit" text NOT NULL,
	"ambiente" "ambiente_arca" NOT NULL,
	"cert_pem" text NOT NULL,
	"key_cifrada" text NOT NULL,
	"sujeto" text NOT NULL,
	"valido_desde" timestamp with time zone NOT NULL,
	"valido_hasta" timestamp with time zone NOT NULL,
	"perfil_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "arca_certificados_cuit_chk" CHECK ("arca_certificados"."cuit" ~ '^[0-9]{11}$')
);
--> statement-breakpoint
CREATE TABLE "arca_secuencias" (
	"cuit" text NOT NULL,
	"ambiente" "ambiente_arca" NOT NULL,
	"punto_venta" integer NOT NULL,
	"tipo" integer NOT NULL,
	"bloqueado_hasta" timestamp with time zone,
	CONSTRAINT "arca_secuencias_cuit_ambiente_punto_venta_tipo_pk" PRIMARY KEY("cuit","ambiente","punto_venta","tipo")
);
--> statement-breakpoint
CREATE TABLE "arca_tokens" (
	"comercio_id" uuid NOT NULL,
	"cuit" text NOT NULL,
	"ambiente" "ambiente_arca" NOT NULL,
	"servicio" text NOT NULL,
	"token_cifrado" text NOT NULL,
	"sign_cifrado" text NOT NULL,
	"expira" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "arca_tokens_comercio_id_cuit_ambiente_servicio_pk" PRIMARY KEY("comercio_id","cuit","ambiente","servicio")
);
--> statement-breakpoint
CREATE TABLE "comprobantes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comercio_id" uuid NOT NULL,
	"sede_id" uuid NOT NULL,
	"caja_id" uuid NOT NULL,
	"venta_id" uuid NOT NULL,
	"asociado_id" uuid,
	"ambiente" "ambiente_arca" NOT NULL,
	"cuit" text NOT NULL,
	"punto_venta" integer NOT NULL,
	"tipo" integer NOT NULL,
	"numero" integer,
	"fecha" date,
	"total" bigint NOT NULL,
	"neto" bigint NOT NULL,
	"iva" bigint NOT NULL,
	"alicuotas" jsonb NOT NULL,
	"estado" "estado_comprobante" DEFAULT 'pendiente' NOT NULL,
	"cae" text,
	"cae_vencimiento" date,
	"observaciones" text,
	"intentos" integer DEFAULT 0 NOT NULL,
	"proximo_intento" timestamp with time zone,
	"autorizado_en" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"cambio_tx" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "comprobantes_comercio_id_key" UNIQUE("comercio_id","id"),
	CONSTRAINT "comprobantes_tipo_chk" CHECK ("comprobantes"."tipo" in (1, 3, 6, 8, 11, 13)),
	CONSTRAINT "comprobantes_autorizado_chk" CHECK (("comprobantes"."estado" = 'autorizado') = ("comprobantes"."cae" is not null)),
	CONSTRAINT "comprobantes_numero_chk" CHECK ("comprobantes"."estado" not in ('en_proceso', 'autorizado') or ("comprobantes"."numero" is not null and "comprobantes"."fecha" is not null))
);
--> statement-breakpoint
ALTER TABLE "sedes" ADD COLUMN "facturacion_desde" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "arca_certificados" ADD CONSTRAINT "arca_certificados_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arca_certificados" ADD CONSTRAINT "arca_certificados_perfil_fk" FOREIGN KEY ("comercio_id","perfil_id") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arca_tokens" ADD CONSTRAINT "arca_tokens_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_sede_fk" FOREIGN KEY ("comercio_id","sede_id") REFERENCES "public"."sedes"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_caja_fk" FOREIGN KEY ("comercio_id","caja_id") REFERENCES "public"."cajas"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_venta_fk" FOREIGN KEY ("comercio_id","venta_id") REFERENCES "public"."ventas"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_asociado_fk" FOREIGN KEY ("comercio_id","asociado_id") REFERENCES "public"."comprobantes"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "arca_certificados_cuit_key" ON "arca_certificados" USING btree ("comercio_id","cuit","ambiente");--> statement-breakpoint
CREATE UNIQUE INDEX "comprobantes_factura_key" ON "comprobantes" USING btree ("venta_id") WHERE "comprobantes"."asociado_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "comprobantes_nota_credito_key" ON "comprobantes" USING btree ("asociado_id") WHERE "comprobantes"."asociado_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "comprobantes_numero_key" ON "comprobantes" USING btree ("cuit","ambiente","punto_venta","tipo","numero") WHERE "comprobantes"."estado" = 'autorizado';--> statement-breakpoint
CREATE INDEX "comprobantes_pendientes_idx" ON "comprobantes" USING btree ("comercio_id","created_at") WHERE "comprobantes"."estado" in ('pendiente', 'en_proceso');--> statement-breakpoint
CREATE INDEX "comprobantes_sede_cambio_idx" ON "comprobantes" USING btree ("comercio_id","sede_id","cambio_tx");