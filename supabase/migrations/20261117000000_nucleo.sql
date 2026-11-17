-- =============================================================================
-- Kiosco POS — núcleo: extensiones, helpers, comercios, terminales y perfiles.
--
-- Convenciones (ver PROJECT_SPEC.md):
--   * Tablas sincronizables: id uuid (v7 generado en el cliente), comercio_id,
--     created_at, updated_at, deleted_at (borrado lógico) y version.
--   * Importes en centavos enteros: siempre bigint (no aplica a estas tablas).
--   * RLS habilitado en todas las tablas. Las escrituras privilegiadas
--     (alta de usuarios, config ARCA, registro de terminales) pasan por la API
--     de Vercel con service_role, que saltea RLS.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- Schema no expuesto por PostgREST para helpers internos.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Tipos
-- -----------------------------------------------------------------------------
create type public.rol_usuario as enum ('admin', 'encargado', 'cajero');
create type public.condicion_iva as enum ('monotributo', 'responsable_inscripto');
create type public.ambiente_arca as enum ('homologacion', 'produccion');

-- -----------------------------------------------------------------------------
-- Trigger genérico: mantiene updated_at y version en cada UPDATE.
-- -----------------------------------------------------------------------------
create or replace function private.tocar_fila()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.version := old.version + 1;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- comercios (tenant raíz)
-- -----------------------------------------------------------------------------
create table public.comercios (
  id                 uuid primary key default gen_random_uuid(),
  razon_social       text not null check (length(trim(razon_social)) > 0),
  cuit               text not null check (cuit ~ '^\d{11}$'),
  condicion_iva      public.condicion_iva not null,
  domicilio          text,
  inicio_actividades date,
  punto_venta        integer check (punto_venta between 1 and 99998),
  ambiente           public.ambiente_arca not null default 'homologacion',
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  deleted_at         timestamptz,
  version            integer not null default 1
);

create unique index comercios_cuit_key on public.comercios (cuit) where deleted_at is null;
create index comercios_updated_at_idx on public.comercios (updated_at);

create trigger comercios_tocar before update on public.comercios
  for each row execute function private.tocar_fila();

-- -----------------------------------------------------------------------------
-- terminales (cajas físicas)
-- -----------------------------------------------------------------------------
create table public.terminales (
  id           uuid primary key default gen_random_uuid(),
  comercio_id  uuid not null references public.comercios (id) on delete restrict,
  nombre       text not null check (length(trim(nombre)) > 0),
  ultimo_sync  timestamptz,
  version_app  text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  version      integer not null default 1
);

create unique index terminales_nombre_key
  on public.terminales (comercio_id, lower(nombre)) where deleted_at is null;
create index terminales_comercio_updated_idx on public.terminales (comercio_id, updated_at);

create trigger terminales_tocar before update on public.terminales
  for each row execute function private.tocar_fila();

-- -----------------------------------------------------------------------------
-- perfiles (usuarios del comercio; los cajeros pueden ser solo-PIN)
-- -----------------------------------------------------------------------------
create table public.perfiles (
  id           uuid primary key default gen_random_uuid(),
  comercio_id  uuid not null references public.comercios (id) on delete restrict,
  user_id      uuid references auth.users (id) on delete set null,
  nombre       text not null check (length(trim(nombre)) > 0),
  rol          public.rol_usuario not null,
  pin_hash     text,
  activo       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  version      integer not null default 1,
  -- Admin y encargado entran con Supabase Auth; el cajero necesita PIN.
  constraint perfiles_credencial_chk check (user_id is not null or pin_hash is not null),
  constraint perfiles_cajero_pin_chk check (rol <> 'cajero' or pin_hash is not null)
);

create unique index perfiles_user_id_key on public.perfiles (user_id) where user_id is not null;
create index perfiles_comercio_updated_idx on public.perfiles (comercio_id, updated_at);

create trigger perfiles_tocar before update on public.perfiles
  for each row execute function private.tocar_fila();

-- -----------------------------------------------------------------------------
-- Helpers de sesión (security definer para no recursar sobre RLS de perfiles)
-- -----------------------------------------------------------------------------
create or replace function private.current_comercio_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.comercio_id
  from public.perfiles p
  where p.user_id = (select auth.uid())
    and p.activo
    and p.deleted_at is null
  limit 1
$$;

create or replace function private.current_rol()
returns public.rol_usuario
language sql
stable
security definer
set search_path = ''
as $$
  select p.rol
  from public.perfiles p
  where p.user_id = (select auth.uid())
    and p.activo
    and p.deleted_at is null
  limit 1
$$;

revoke all on function private.current_comercio_id() from public, anon;
revoke all on function private.current_rol() from public, anon;
grant execute on function private.current_comercio_id() to authenticated;
grant execute on function private.current_rol() to authenticated;

-- -----------------------------------------------------------------------------
-- RLS: lectura acotada al comercio del usuario autenticado.
-- Escrituras: solo service_role (API de Vercel), que saltea RLS.
-- -----------------------------------------------------------------------------
alter table public.comercios  enable row level security;
alter table public.terminales enable row level security;
alter table public.perfiles   enable row level security;

revoke all on public.comercios, public.terminales, public.perfiles from anon;
revoke insert, update, delete on public.comercios, public.terminales, public.perfiles
  from authenticated;
grant select on public.comercios, public.terminales, public.perfiles to authenticated;

create policy comercios_select on public.comercios
  for select to authenticated
  using (id = (select private.current_comercio_id()));

create policy terminales_select on public.terminales
  for select to authenticated
  using (comercio_id = (select private.current_comercio_id()));

create policy perfiles_select on public.perfiles
  for select to authenticated
  using (comercio_id = (select private.current_comercio_id()));
