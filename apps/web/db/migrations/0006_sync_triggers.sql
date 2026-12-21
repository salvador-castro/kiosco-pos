-- Sync (F2.2) triggers.
--   tocar_fila now keeps an updated_at the writer set on purpose (a caja's change pushed
--   with its own time: "last change wins" compares those times); otherwise now().
--   marcar_cambio stamps cambio_tx with the writing transaction (pull cursor).
--   bloquear_update: append-only tables.

CREATE OR REPLACE FUNCTION "public"."tocar_fila"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.updated_at IS NOT DISTINCT FROM OLD.updated_at THEN
    NEW.updated_at := now();
  END IF;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION "public"."marcar_cambio"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.cambio_tx := pg_catalog.pg_current_xact_id()::text::bigint;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "categorias_tocar" BEFORE UPDATE ON "categorias"
  FOR EACH ROW EXECUTE FUNCTION "public"."tocar_fila"();
--> statement-breakpoint
CREATE TRIGGER "proveedores_tocar" BEFORE UPDATE ON "proveedores"
  FOR EACH ROW EXECUTE FUNCTION "public"."tocar_fila"();
--> statement-breakpoint
CREATE TRIGGER "productos_tocar" BEFORE UPDATE ON "productos"
  FOR EACH ROW EXECUTE FUNCTION "public"."tocar_fila"();
--> statement-breakpoint
CREATE TRIGGER "producto_sede_tocar" BEFORE UPDATE ON "producto_sede"
  FOR EACH ROW EXECUTE FUNCTION "public"."tocar_fila"();
--> statement-breakpoint
CREATE TRIGGER "producto_codigos_tocar" BEFORE UPDATE ON "producto_codigos"
  FOR EACH ROW EXECUTE FUNCTION "public"."tocar_fila"();
--> statement-breakpoint
CREATE TRIGGER "turnos_tocar" BEFORE UPDATE ON "turnos"
  FOR EACH ROW EXECUTE FUNCTION "public"."tocar_fila"();
--> statement-breakpoint
CREATE TRIGGER "ventas_tocar" BEFORE UPDATE ON "ventas"
  FOR EACH ROW EXECUTE FUNCTION "public"."tocar_fila"();
--> statement-breakpoint
CREATE TRIGGER "comercios_marcar_cambio" BEFORE INSERT OR UPDATE ON "comercios"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "sedes_marcar_cambio" BEFORE INSERT OR UPDATE ON "sedes"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "cajas_marcar_cambio" BEFORE INSERT OR UPDATE ON "cajas"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "perfiles_marcar_cambio" BEFORE INSERT OR UPDATE ON "perfiles"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "perfil_sedes_marcar_cambio" BEFORE INSERT OR UPDATE ON "perfil_sedes"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "categorias_marcar_cambio" BEFORE INSERT OR UPDATE ON "categorias"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "proveedores_marcar_cambio" BEFORE INSERT OR UPDATE ON "proveedores"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "productos_marcar_cambio" BEFORE INSERT OR UPDATE ON "productos"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "producto_sede_marcar_cambio" BEFORE INSERT OR UPDATE ON "producto_sede"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "producto_codigos_marcar_cambio" BEFORE INSERT OR UPDATE ON "producto_codigos"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "historial_precios_marcar_cambio" BEFORE INSERT OR UPDATE ON "historial_precios"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "movimientos_stock_marcar_cambio" BEFORE INSERT OR UPDATE ON "movimientos_stock"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "config_marcar_cambio" BEFORE INSERT OR UPDATE ON "config"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "historial_precios_append_only" BEFORE UPDATE ON "historial_precios"
  FOR EACH ROW EXECUTE FUNCTION "public"."bloquear_update"();
--> statement-breakpoint
CREATE TRIGGER "movimientos_stock_append_only" BEFORE UPDATE ON "movimientos_stock"
  FOR EACH ROW EXECUTE FUNCTION "public"."bloquear_update"();
--> statement-breakpoint
CREATE TRIGGER "movimientos_caja_append_only" BEFORE UPDATE ON "movimientos_caja"
  FOR EACH ROW EXECUTE FUNCTION "public"."bloquear_update"();
--> statement-breakpoint
CREATE TRIGGER "arqueos_caja_append_only" BEFORE UPDATE ON "arqueos_caja"
  FOR EACH ROW EXECUTE FUNCTION "public"."bloquear_update"();
--> statement-breakpoint
CREATE TRIGGER "venta_items_append_only" BEFORE UPDATE ON "venta_items"
  FOR EACH ROW EXECUTE FUNCTION "public"."bloquear_update"();
--> statement-breakpoint
CREATE TRIGGER "venta_pagos_append_only" BEFORE UPDATE ON "venta_pagos"
  FOR EACH ROW EXECUTE FUNCTION "public"."bloquear_update"();
