-- =============================================================================
-- Grants explícitos para los roles de la Data API.
--
-- maxiKiosco no otorga USAGE sobre `public` a los roles de la API por defecto
-- (con la secret key, PostgREST respondía 42501 "permission denied for schema public").
-- No dependemos de defaults del proyecto: todo permiso se declara acá.
--
--   service_role  → secret key (sb_secret_…), solo en la API de Vercel. Acceso total
--                   a public; RLS no aplica (bypassrls). Incluye objetos futuros.
--   authenticated → usuarios logueados: solo lo que cada migración otorga por tabla
--                   (hoy: SELECT), siempre filtrado por RLS.
--   anon          → sin acceso a public (nada de la app es público).
-- =============================================================================

grant usage on schema public to authenticated, service_role;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Objetos que creen las migraciones futuras (corren como el owner de las migraciones).
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;
