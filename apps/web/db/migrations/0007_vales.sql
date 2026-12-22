ALTER TYPE "public"."medio_pago" ADD VALUE 'vale';--> statement-breakpoint
CREATE TABLE "cobros_vale" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"sede_id" uuid NOT NULL,
	"caja_id" uuid NOT NULL,
	"vale_id" uuid NOT NULL,
	"turno_id" uuid NOT NULL,
	"perfil_id" uuid NOT NULL,
	"medio" "medio_pago" NOT NULL,
	"monto" bigint NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"cambio_tx" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "cobros_vale_monto_chk" CHECK ("cobros_vale"."monto" > 0 and "cobros_vale"."medio"::text <> 'vale')
);
--> statement-breakpoint
CREATE TABLE "vales" (
	"id" uuid PRIMARY KEY NOT NULL,
	"comercio_id" uuid NOT NULL,
	"sede_id" uuid NOT NULL,
	"caja_id" uuid NOT NULL,
	"venta_id" uuid NOT NULL,
	"numero" text NOT NULL,
	"perfil_id" uuid NOT NULL,
	"monto" bigint NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"cambio_tx" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "vales_comercio_id_key" UNIQUE("comercio_id","id"),
	CONSTRAINT "vales_monto_chk" CHECK ("vales"."monto" > 0)
);
--> statement-breakpoint
ALTER TABLE "cobros_vale" ADD CONSTRAINT "cobros_vale_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobros_vale" ADD CONSTRAINT "cobros_vale_vale_fk" FOREIGN KEY ("comercio_id","vale_id") REFERENCES "public"."vales"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobros_vale" ADD CONSTRAINT "cobros_vale_sede_fk" FOREIGN KEY ("comercio_id","sede_id") REFERENCES "public"."sedes"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobros_vale" ADD CONSTRAINT "cobros_vale_caja_fk" FOREIGN KEY ("comercio_id","caja_id") REFERENCES "public"."cajas"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobros_vale" ADD CONSTRAINT "cobros_vale_turno_fk" FOREIGN KEY ("comercio_id","turno_id") REFERENCES "public"."turnos"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobros_vale" ADD CONSTRAINT "cobros_vale_perfil_fk" FOREIGN KEY ("comercio_id","perfil_id") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vales" ADD CONSTRAINT "vales_comercio_id_comercios_id_fk" FOREIGN KEY ("comercio_id") REFERENCES "public"."comercios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vales" ADD CONSTRAINT "vales_sede_fk" FOREIGN KEY ("comercio_id","sede_id") REFERENCES "public"."sedes"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vales" ADD CONSTRAINT "vales_caja_fk" FOREIGN KEY ("comercio_id","caja_id") REFERENCES "public"."cajas"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vales" ADD CONSTRAINT "vales_venta_fk" FOREIGN KEY ("comercio_id","venta_id") REFERENCES "public"."ventas"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vales" ADD CONSTRAINT "vales_perfil_fk" FOREIGN KEY ("comercio_id","perfil_id") REFERENCES "public"."perfiles"("comercio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cobros_vale_vale_idx" ON "cobros_vale" USING btree ("vale_id");--> statement-breakpoint
CREATE INDEX "cobros_vale_cambio_idx" ON "cobros_vale" USING btree ("comercio_id","cambio_tx");--> statement-breakpoint
CREATE UNIQUE INDEX "vales_venta_key" ON "vales" USING btree ("venta_id");--> statement-breakpoint
CREATE INDEX "vales_cambio_idx" ON "vales" USING btree ("comercio_id","cambio_tx");