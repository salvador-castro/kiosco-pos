-- Vales (22/12): append-only, and pulled by every caja of the comercio (cambio_tx).
CREATE TRIGGER "vales_marcar_cambio" BEFORE INSERT OR UPDATE ON "vales"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "cobros_vale_marcar_cambio" BEFORE INSERT OR UPDATE ON "cobros_vale"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "vales_append_only" BEFORE UPDATE ON "vales"
  FOR EACH ROW EXECUTE FUNCTION "public"."bloquear_update"();
--> statement-breakpoint
CREATE TRIGGER "cobros_vale_append_only" BEFORE UPDATE ON "cobros_vale"
  FOR EACH ROW EXECUTE FUNCTION "public"."bloquear_update"();
