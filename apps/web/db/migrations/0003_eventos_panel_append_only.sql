-- The panel audit is append-only, like eventos_seguridad.
CREATE TRIGGER "eventos_panel_append_only" BEFORE UPDATE ON "eventos_panel"
  FOR EACH ROW EXECUTE FUNCTION "public"."bloquear_update"();
