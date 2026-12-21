CREATE TYPE "public"."tipo_evento_panel" AS ENUM('login_ok', 'login_fallido', 'login_bloqueado', 'mfa_enrolado', 'mfa_ok', 'mfa_fallido', 'logout', 'sede_creada', 'caja_creada');--> statement-breakpoint
CREATE TABLE "eventos_panel" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comercio_id" uuid,
	"perfil_id" uuid,
	"tipo" "tipo_evento_panel" NOT NULL,
	"detalle" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "credenciales" ADD COLUMN "totp_ultimo_contador" integer;--> statement-breakpoint
ALTER TABLE "eventos_panel" ADD CONSTRAINT "eventos_panel_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_panel" ADD CONSTRAINT "eventos_panel_perfil_id_perfiles_id_fk" FOREIGN KEY ("perfil_id") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "eventos_panel_comercio_idx" ON "eventos_panel" USING btree ("comercio_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "eventos_panel_perfil_idx" ON "eventos_panel" USING btree ("perfil_id","created_at" DESC NULLS LAST);