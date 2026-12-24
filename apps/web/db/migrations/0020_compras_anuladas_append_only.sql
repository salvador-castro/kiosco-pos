CREATE TRIGGER "compras_anuladas_append_only" BEFORE UPDATE ON "compras_anuladas"
  FOR EACH ROW EXECUTE FUNCTION "public"."bloquear_update"();
