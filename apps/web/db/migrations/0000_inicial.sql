CREATE TYPE "public"."ambiente_arca" AS ENUM('homologacion', 'produccion');--> statement-breakpoint
CREATE TYPE "public"."condicion_iva" AS ENUM('monotributo', 'responsable_inscripto');--> statement-breakpoint
CREATE TYPE "public"."rol_usuario" AS ENUM('admin', 'duenio', 'encargado', 'cajero');--> statement-breakpoint
CREATE TYPE "public"."tipo_evento_seguridad" AS ENUM('pin_ok', 'pin_fallido', 'pin_bloqueo', 'item_quitado', 'venta_cancelada', 'precio_modificado', 'descuento_aplicado', 'usuario_alta', 'usuario_rol_cambiado', 'usuario_desactivado', 'usuario_reactivado', 'pin_reseteado', 'ajuste_modificado', 'cajon_abierto_manual', 'ticket_reimpreso', 'caja_vinculada', 'usuario_sedes_cambiadas', 'producto_revisado', 'turno_cierre_forzado', 'retiro_autorizado');--> statement-breakpoint
CREATE TABLE "cajas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comercio_id" uuid NOT NULL,
	"sede_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"numero" integer NOT NULL,
	"ultimo_sync" timestamp with time zone,
	"version_app" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "cajas_nombre_chk" CHECK (length(trim(nombre)) > 0),
	CONSTRAINT "cajas_numero_chk" CHECK (numero between 1 and 99)
);
--> statement-breakpoint
CREATE TABLE "comercios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"razon_social" text NOT NULL,
	"cuit" text,
	"condicion_iva" "condicion_iva",
	"domicilio" text,
	"inicio_actividades" date,
	"punto_venta" integer,
	"ambiente" "ambiente_arca" DEFAULT 'homologacion' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "comercios_razon_social_chk" CHECK (length(trim(razon_social)) > 0),
	CONSTRAINT "comercios_cuit_chk" CHECK (cuit is null or cuit ~ '^[0-9]{11}$'),
	CONSTRAINT "comercios_punto_venta_chk" CHECK (punto_venta is null or punto_venta between 1 and 99998)
);
--> statement-breakpoint
CREATE TABLE "credenciales" (
	"perfil_id" uuid PRIMARY KEY NOT NULL,
	"password_hash" text NOT NULL,
	"totp_secreto" text,
	"totp_confirmado_en" timestamp with time zone,
	"fallos_consecutivos" integer DEFAULT 0 NOT NULL,
	"bloqueado_hasta" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dispositivos_caja" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comercio_id" uuid NOT NULL,
	"caja_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"nombre_equipo" text,
	"vinculado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"ultimo_uso_en" timestamp with time zone,
	"revocado_en" timestamp with time zone,
	"revocado_por" uuid
);
--> statement-breakpoint
CREATE TABLE "eventos_seguridad" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"sede_id" uuid NOT NULL,
	"caja_id" uuid NOT NULL,
	"perfil_id" uuid,
	"autorizado_por" uuid,
	"turno_id" uuid,
	"tipo" "tipo_evento_seguridad" NOT NULL,
	"detalle" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ocurrido_en" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "perfil_sedes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comercio_id" uuid NOT NULL,
	"perfil_id" uuid NOT NULL,
	"sede_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "perfiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comercio_id" uuid NOT NULL,
	"email" text,
	"nombre" text NOT NULL,
	"rol" "rol_usuario" NOT NULL,
	"pin_hash" text,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "perfiles_nombre_chk" CHECK (length(trim(nombre)) > 0),
	CONSTRAINT "perfiles_email_chk" CHECK (email is null or (email = lower(email) and email like '%_@_%')),
	CONSTRAINT "perfiles_credencial_chk" CHECK (email is not null or pin_hash is not null),
	CONSTRAINT "perfiles_cajero_pin_chk" CHECK (rol <> 'cajero' or pin_hash is not null)
);
--> statement-breakpoint
CREATE TABLE "sedes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comercio_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"codigo" text NOT NULL,
	"domicilio" text,
	"activa" boolean DEFAULT true NOT NULL,
	"razon_social" text,
	"cuit" text,
	"condicion_iva" "condicion_iva",
	"inicio_actividades" date,
	"punto_venta" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "sedes_nombre_chk" CHECK (length(trim(nombre)) > 0),
	CONSTRAINT "sedes_codigo_chk" CHECK (codigo ~ '^[A-Z0-9]{2,4}$'),
	CONSTRAINT "sedes_razon_social_chk" CHECK (razon_social is null or length(trim(razon_social)) > 0),
	CONSTRAINT "sedes_cuit_chk" CHECK (cuit is null or cuit ~ '^[0-9]{11}$'),
	CONSTRAINT "sedes_punto_venta_chk" CHECK (punto_venta is null or punto_venta between 1 and 99998)
);
--> statement-breakpoint
CREATE TABLE "sesiones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"perfil_id" uuid NOT NULL,
	"comercio_id" uuid NOT NULL,
	"mfa_verificada_en" timestamp with time zone,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL,
	"expira_en" timestamp with time zone NOT NULL,
	"ultimo_uso_en" timestamp with time zone,
	"ip" text,
	"user_agent" text,
	"revocada_en" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "cajas" ADD CONSTRAINT "cajas_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cajas" ADD CONSTRAINT "cajas_sede_id_sedes_id_fk" FOREIGN KEY ("sede_id") REFERENCES "public"."sedes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credenciales" ADD CONSTRAINT "credenciales_perfil_id_perfiles_id_fk" FOREIGN KEY ("perfil_id") REFERENCES "public"."perfiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispositivos_caja" ADD CONSTRAINT "dispositivos_caja_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispositivos_caja" ADD CONSTRAINT "dispositivos_caja_caja_id_cajas_id_fk" FOREIGN KEY ("caja_id") REFERENCES "public"."cajas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispositivos_caja" ADD CONSTRAINT "dispositivos_caja_vinculado_por_perfiles_id_fk" FOREIGN KEY ("vinculado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispositivos_caja" ADD CONSTRAINT "dispositivos_caja_revocado_por_perfiles_id_fk" FOREIGN KEY ("revocado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_seguridad" ADD CONSTRAINT "eventos_seguridad_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_seguridad" ADD CONSTRAINT "eventos_seguridad_sede_id_sedes_id_fk" FOREIGN KEY ("sede_id") REFERENCES "public"."sedes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_seguridad" ADD CONSTRAINT "eventos_seguridad_caja_id_cajas_id_fk" FOREIGN KEY ("caja_id") REFERENCES "public"."cajas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_seguridad" ADD CONSTRAINT "eventos_seguridad_perfil_id_perfiles_id_fk" FOREIGN KEY ("perfil_id") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_seguridad" ADD CONSTRAINT "eventos_seguridad_autorizado_por_perfiles_id_fk" FOREIGN KEY ("autorizado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "perfil_sedes" ADD CONSTRAINT "perfil_sedes_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "perfil_sedes" ADD CONSTRAINT "perfil_sedes_perfil_id_perfiles_id_fk" FOREIGN KEY ("perfil_id") REFERENCES "public"."perfiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "perfil_sedes" ADD CONSTRAINT "perfil_sedes_sede_id_sedes_id_fk" FOREIGN KEY ("sede_id") REFERENCES "public"."sedes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "perfiles" ADD CONSTRAINT "perfiles_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sedes" ADD CONSTRAINT "sedes_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sesiones" ADD CONSTRAINT "sesiones_perfil_id_perfiles_id_fk" FOREIGN KEY ("perfil_id") REFERENCES "public"."perfiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sesiones" ADD CONSTRAINT "sesiones_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cajas_nombre_key" ON "cajas" USING btree ("sede_id",lower("nombre")) WHERE "cajas"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "cajas_numero_key" ON "cajas" USING btree ("sede_id","numero") WHERE "cajas"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "cajas_comercio_updated_idx" ON "cajas" USING btree ("comercio_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "comercios_cuit_key" ON "comercios" USING btree ("cuit") WHERE "comercios"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "comercios_updated_at_idx" ON "comercios" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "dispositivos_caja_token_hash_key" ON "dispositivos_caja" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "dispositivos_caja_activo_key" ON "dispositivos_caja" USING btree ("caja_id") WHERE "dispositivos_caja"."revocado_en" is null;--> statement-breakpoint
CREATE INDEX "eventos_seguridad_comercio_idx" ON "eventos_seguridad" USING btree ("comercio_id","ocurrido_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "eventos_seguridad_sede_idx" ON "eventos_seguridad" USING btree ("comercio_id","sede_id","ocurrido_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "eventos_seguridad_caja_idx" ON "eventos_seguridad" USING btree ("caja_id","ocurrido_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "eventos_seguridad_perfil_idx" ON "eventos_seguridad" USING btree ("comercio_id","perfil_id","ocurrido_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "eventos_seguridad_turno_idx" ON "eventos_seguridad" USING btree ("turno_id");--> statement-breakpoint
CREATE UNIQUE INDEX "perfil_sedes_key" ON "perfil_sedes" USING btree ("perfil_id","sede_id") WHERE "perfil_sedes"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "perfil_sedes_comercio_updated_idx" ON "perfil_sedes" USING btree ("comercio_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "perfiles_email_key" ON "perfiles" USING btree ("email") WHERE "perfiles"."email" is not null and "perfiles"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "perfiles_comercio_updated_idx" ON "perfiles" USING btree ("comercio_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sedes_nombre_key" ON "sedes" USING btree ("comercio_id",lower("nombre")) WHERE "sedes"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "sedes_codigo_key" ON "sedes" USING btree ("comercio_id","codigo") WHERE "sedes"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "sedes_comercio_updated_idx" ON "sedes" USING btree ("comercio_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sesiones_token_hash_key" ON "sesiones" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "sesiones_perfil_idx" ON "sesiones" USING btree ("perfil_id");