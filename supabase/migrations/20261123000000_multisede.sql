-- =============================================================================
-- Multi-sede (Fase 1, bloque 6): comercio → sedes → cajas, rol dueño.
--
--  - Rol nuevo `duenio` (todo lo de negocio en todas las sedes; en la UI "Dueño").
--  - `sedes` y `perfil_sedes` (encargados y cajeros; admin y dueño acceden a todas).
--  - `terminales` pasa a `cajas` con sede y número (únicos por sede). Las existentes van a
--    una "Sede 1" (S01) por comercio, numeradas por orden de creación.
--  - `eventos_seguridad`: terminal_id → caja_id, sede_id (desde la caja) y turno_id (la FK
--    se agrega en la Fase 2, cuando exista la tabla de turnos).
--  - Tipos de evento nuevos: caja_vinculada, usuario_sedes_cambiadas, producto_revisado.
--  - Helper private.current_sede_ids() para las policies por sede de la Fase 2.
-- Sincronizado con packages/shared (ROLES, TIPOS_EVENTO_SEGURIDAD) y el esquema local 0005.
-- =============================================================================

alter type public.rol_usuario add value if not exists 'duenio';
alter type public.tipo_evento_seguridad add value if not exists 'caja_vinculada';
alter type public.tipo_evento_seguridad add value if not exists 'usuario_sedes_cambiadas';
alter type public.tipo_evento_seguridad add value if not exists 'producto_revisado';

-- -----------------------------------------------------------------------------
-- Sedes
-- -----------------------------------------------------------------------------
create table public.sedes (
  id           uuid primary key default gen_random_uuid(),
  comercio_id  uuid not null references public.comercios (id) on delete restrict,
  nombre       text not null check (length(trim(nombre)) > 0),
  codigo       text not null check (codigo ~ '^[A-Z0-9]{2,4}$'),
  domicilio    text,
  activa       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  version      integer not null default 1
);

create unique index sedes_nombre_key
  on public.sedes (comercio_id, lower(nombre)) where deleted_at is null;
create unique index sedes_codigo_key
  on public.sedes (comercio_id, codigo) where deleted_at is null;
create index sedes_comercio_updated_idx on public.sedes (comercio_id, updated_at);
create trigger sedes_tocar before update on public.sedes
  for each row execute function private.tocar_fila();

-- "Sede 1" for every comercio that already has terminals.
insert into public.sedes (comercio_id, nombre, codigo, domicilio)
select c.id, 'Sede 1', 'S01', c.domicilio
from public.comercios c
where exists (select 1 from public.terminales t where t.comercio_id = c.id);

-- -----------------------------------------------------------------------------
-- terminales → cajas
-- -----------------------------------------------------------------------------
alter table public.terminales rename to cajas;
alter table public.cajas add column sede_id uuid references public.sedes (id) on delete restrict;
alter table public.cajas add column numero integer check (numero between 1 and 99);

update public.cajas c
set sede_id = s.id,
    numero  = n.numero
from public.sedes s,
     (select id, row_number() over (partition by comercio_id order by created_at, id) as numero
      from public.cajas) n
where s.comercio_id = c.comercio_id
  and n.id = c.id;

alter table public.cajas alter column sede_id set not null;
alter table public.cajas alter column numero set not null;

drop index public.terminales_nombre_key;
create unique index cajas_nombre_key
  on public.cajas (sede_id, lower(nombre)) where deleted_at is null;
create unique index cajas_numero_key
  on public.cajas (sede_id, numero) where deleted_at is null;
alter index public.terminales_comercio_updated_idx rename to cajas_comercio_updated_idx;
alter trigger terminales_tocar on public.cajas rename to cajas_tocar;
alter policy terminales_select on public.cajas rename to cajas_select;

-- -----------------------------------------------------------------------------
-- perfil_sedes
-- -----------------------------------------------------------------------------
create table public.perfil_sedes (
  id           uuid primary key default gen_random_uuid(),
  comercio_id  uuid not null references public.comercios (id) on delete restrict,
  perfil_id    uuid not null references public.perfiles (id) on delete cascade,
  sede_id      uuid not null references public.sedes (id) on delete restrict,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  version      integer not null default 1
);

create unique index perfil_sedes_key
  on public.perfil_sedes (perfil_id, sede_id) where deleted_at is null;
create index perfil_sedes_comercio_updated_idx on public.perfil_sedes (comercio_id, updated_at);
create trigger perfil_sedes_tocar before update on public.perfil_sedes
  for each row execute function private.tocar_fila();

-- Existing encargados and cajeros go to their comercio's Sede 1.
insert into public.perfil_sedes (comercio_id, perfil_id, sede_id)
select p.comercio_id, p.id, s.id
from public.perfiles p
join public.sedes s on s.comercio_id = p.comercio_id and s.codigo = 'S01'
where p.rol in ('encargado', 'cajero') and p.deleted_at is null;

-- -----------------------------------------------------------------------------
-- eventos_seguridad: caja, sede y turno
-- -----------------------------------------------------------------------------
alter table public.eventos_seguridad rename column terminal_id to caja_id;
alter table public.eventos_seguridad add column sede_id uuid references public.sedes (id) on delete restrict;
alter table public.eventos_seguridad add column turno_id uuid;

-- One-time structural backfill: the table is append-only (trigger blocks UPDATE), so the
-- trigger is disabled only for this statement, inside the migration's transaction.
alter table public.eventos_seguridad disable trigger eventos_seguridad_append_only;
update public.eventos_seguridad e
set sede_id = c.sede_id
from public.cajas c
where c.id = e.caja_id;
alter table public.eventos_seguridad enable trigger eventos_seguridad_append_only;

alter table public.eventos_seguridad alter column sede_id set not null;
create index eventos_seguridad_sede_idx
  on public.eventos_seguridad (comercio_id, sede_id, ocurrido_en desc);
create index eventos_seguridad_turno_idx on public.eventos_seguridad (turno_id);

-- -----------------------------------------------------------------------------
-- Sede scope helper and RLS
-- -----------------------------------------------------------------------------
-- Sedes the authenticated user can see: every sede of the comercio for admin and dueño,
-- the assigned ones for encargado and cajero.
create or replace function private.current_sede_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.id
  from public.sedes s
  join public.perfiles p on p.comercio_id = s.comercio_id
  where p.user_id = (select auth.uid())
    and p.activo
    and p.deleted_at is null
    and s.deleted_at is null
    and (
      -- Compared as text: 'duenio' was added to the enum in this same transaction.
      p.rol::text in ('admin', 'duenio')
      or exists (
        select 1 from public.perfil_sedes ps
        where ps.perfil_id = p.id and ps.sede_id = s.id and ps.deleted_at is null
      )
    )
$$;
revoke all on function private.current_sede_ids() from public, anon;
grant execute on function private.current_sede_ids() to authenticated;

alter table public.sedes enable row level security;
alter table public.perfil_sedes enable row level security;
revoke all on public.sedes, public.perfil_sedes from anon;
revoke insert, update, delete on public.sedes, public.perfil_sedes from authenticated;
grant select on public.sedes, public.perfil_sedes to authenticated;

create policy sedes_select on public.sedes
  for select to authenticated
  using (comercio_id = (select private.current_comercio_id()));

create policy perfil_sedes_select on public.perfil_sedes
  for select to authenticated
  using (comercio_id = (select private.current_comercio_id()));
