ALTER TYPE "public"."condicion_iva" ADD VALUE 'exento';--> statement-breakpoint
ALTER TABLE "comercios" ADD COLUMN "ingresos_brutos" text;--> statement-breakpoint
ALTER TABLE "sedes" ADD COLUMN "ingresos_brutos" text;