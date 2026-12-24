ALTER TYPE "public"."tipo_evento_panel" ADD VALUE 'compra_anulada' BEFORE 'envio_creado';--> statement-breakpoint
CREATE TABLE "compras_anuladas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"compra_id" uuid NOT NULL,
	"perfil_id" uuid NOT NULL,
	"motivo" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compras_anuladas_comercio_id_key" UNIQUE("comercio_id","id")
);
--> statement-breakpoint
ALTER TABLE "compras_anuladas" ADD CONSTRAINT "compras_anuladas_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compras_anuladas" ADD CONSTRAINT "compras_anuladas_compra_fk" FOREIGN KEY ("comercio_id","compra_id") REFERENCES "public"."compras"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compras_anuladas" ADD CONSTRAINT "compras_anuladas_perfil_fk" FOREIGN KEY ("comercio_id","perfil_id") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "compras_anuladas_compra_key" ON "compras_anuladas" USING btree ("comercio_id","compra_id");