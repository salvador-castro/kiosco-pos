ALTER TYPE "public"."tipo_evento_panel" ADD VALUE 'mfa_recuperacion' BEFORE 'logout';--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_panel" ADD VALUE 'codigos_recuperacion_generados' BEFORE 'logout';--> statement-breakpoint
CREATE TABLE "codigos_recuperacion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"perfil_id" uuid NOT NULL,
	"codigo_hash" text NOT NULL,
	"usado_en" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "codigos_recuperacion" ADD CONSTRAINT "codigos_recuperacion_perfil_id_perfiles_id_fk" FOREIGN KEY ("perfil_id") REFERENCES "public"."perfiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "codigos_recuperacion_perfil_idx" ON "codigos_recuperacion" USING btree ("perfil_id");--> statement-breakpoint
CREATE UNIQUE INDEX "codigos_recuperacion_hash_key" ON "codigos_recuperacion" USING btree ("codigo_hash");