-- Triggers (drizzle-kit does not model them; custom migration).
--   tocar_fila:      keeps updated_at and version on every UPDATE of a synced table.
--   bloquear_update: append-only tables (auditoría) reject UPDATE.
-- A new synced table needs its own `<tabla>_tocar` trigger in a new custom migration
-- (`pnpm --filter @kiosco/web db:generate --custom --name <nombre>`).

CREATE FUNCTION "public"."tocar_fila"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  NEW.version := OLD.version + 1;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION "public"."bloquear_update"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION '% es append-only', TG_TABLE_NAME USING ERRCODE = '42501';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "comercios_tocar" BEFORE UPDATE ON "comercios"
  FOR EACH ROW EXECUTE FUNCTION "public"."tocar_fila"();
--> statement-breakpoint
CREATE TRIGGER "sedes_tocar" BEFORE UPDATE ON "sedes"
  FOR EACH ROW EXECUTE FUNCTION "public"."tocar_fila"();
--> statement-breakpoint
CREATE TRIGGER "cajas_tocar" BEFORE UPDATE ON "cajas"
  FOR EACH ROW EXECUTE FUNCTION "public"."tocar_fila"();
--> statement-breakpoint
CREATE TRIGGER "perfiles_tocar" BEFORE UPDATE ON "perfiles"
  FOR EACH ROW EXECUTE FUNCTION "public"."tocar_fila"();
--> statement-breakpoint
CREATE TRIGGER "perfil_sedes_tocar" BEFORE UPDATE ON "perfil_sedes"
  FOR EACH ROW EXECUTE FUNCTION "public"."tocar_fila"();
--> statement-breakpoint
CREATE TRIGGER "eventos_seguridad_append_only" BEFORE UPDATE ON "eventos_seguridad"
  FOR EACH ROW EXECUTE FUNCTION "public"."bloquear_update"();
