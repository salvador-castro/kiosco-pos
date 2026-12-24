-- Comprobantes: the server updates them (estado, CAE) and they come down to the cajas.
CREATE TRIGGER "comprobantes_tocar" BEFORE UPDATE ON "comprobantes"
  FOR EACH ROW EXECUTE FUNCTION "public"."tocar_fila"();
--> statement-breakpoint
CREATE TRIGGER "comprobantes_marcar_cambio" BEFORE INSERT OR UPDATE ON "comprobantes"
  FOR EACH ROW EXECUTE FUNCTION "public"."marcar_cambio"();
