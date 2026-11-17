-- =============================================================================
-- Eventos de seguridad (append-only): intentos de PIN, bloqueos y logins OK.
--
-- Se generan offline en cada terminal (SQLite) y suben vía outbox → /api/sync/push
-- (service_role). Nadie los edita: un trigger bloquea UPDATE.
-- Lectura: solo admin y encargado del mismo comercio.
-- =============================================================================

create type public.tipo_evento_seguridad as enum ('pin_ok', 'pin_fallido', 'pin_bloqueo');

create table public.eventos_seguridad (
  id           uuid primary key,                       -- UUID v7 generado en la terminal
  comercio_id  uuid not null references public.comercios (id) on delete restrict,
  terminal_id  uuid not null references public.terminales (id) on delete restrict,
  perfil_id    uuid references public.perfiles (id) on delete set null, -- perfil elegido en el login
  tipo         public.tipo_evento_seguridad not null,
  -- p. ej. { "fallos_consecutivos": 5, "bloqueado_hasta": "...", "duracion_s": 300 }
  detalle      jsonb not null default '{}'::jsonb,
  ocurrido_en  timestamptz not null,                   -- reloj de la terminal
  created_at   timestamptz not null default now()      -- recepción en el servidor
);

create index eventos_seguridad_comercio_idx
  on public.eventos_seguridad (comercio_id, ocurrido_en desc);
create index eventos_seguridad_terminal_idx
  on public.eventos_seguridad (terminal_id, ocurrido_en desc);

create or replace function private.bloquear_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% es append-only', tg_table_name using errcode = '42501';
end;
$$;

create trigger eventos_seguridad_append_only before update on public.eventos_seguridad
  for each row execute function private.bloquear_update();

alter table public.eventos_seguridad enable row level security;

revoke all on public.eventos_seguridad from anon;
revoke insert, update, delete on public.eventos_seguridad from authenticated;
grant select on public.eventos_seguridad to authenticated;

create policy eventos_seguridad_select on public.eventos_seguridad
  for select to authenticated
  using (
    comercio_id = (select private.current_comercio_id())
    and (select private.current_rol()) in ('admin', 'encargado')
  );
