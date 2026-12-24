-- Stock (24/12): envíos bajan a las cajas de su sede (cambio_tx); recepciones, ítems y
-- compras son append-only; un envío se puede actualizar (estado) y lleva tocar_fila.
CREATE TRIGGER "envios_tocar" BEFORE UPDATE ON "envios"
  FOR EACH ROW EXECUTE FUNCTION "public"."tocar_fila"();
--> statement-breakpoint
CREATE TRIGGER "envios_marcar_cambio" BEFORE INSERT OR UPDATE ON "envios"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "envio_items_marcar_cambio" BEFORE INSERT OR UPDATE ON "envio_items"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "recepciones_marcar_cambio" BEFORE INSERT OR UPDATE ON "recepciones"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
--> statement-breakpoint
CREATE TRIGGER "envio_items_append_only" BEFORE UPDATE ON "envio_items"
  FOR EACH ROW EXECUTE FUNCTION "public"."bloquear_update"();
--> statement-breakpoint
CREATE TRIGGER "recepciones_append_only" BEFORE UPDATE ON "recepciones"
  FOR EACH ROW EXECUTE FUNCTION "public"."bloquear_update"();
--> statement-breakpoint
CREATE TRIGGER "compras_append_only" BEFORE UPDATE ON "compras"
  FOR EACH ROW EXECUTE FUNCTION "public"."bloquear_update"();
--> statement-breakpoint
CREATE TRIGGER "compra_items_append_only" BEFORE UPDATE ON "compra_items"
  FOR EACH ROW EXECUTE FUNCTION "public"."bloquear_update"();
