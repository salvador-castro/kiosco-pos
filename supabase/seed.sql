-- Datos de desarrollo (solo para maxiKiosco/dev; nunca en producción).
-- Aplicar con: pnpm db:push:seed  ·  Limpiar con: pnpm db:seed:clean --confirm

insert into public.comercios (id, razon_social, cuit, condicion_iva, domicilio, punto_venta, ambiente)
values (
  '0193a000-0000-7000-8000-000000000001',
  'Kiosco Demo',
  '20111111112',
  'monotributo',
  'Av. Siempreviva 742, CABA',
  1,
  'homologacion'
)
on conflict (id) do nothing;

-- Sede Medrano (MED) con su Caja 1. En una base que ya tenía la caja antes de multi-sede,
-- la migración la asignó a "Sede 1" (S01) y estos inserts no la tocan (on conflict).
insert into public.sedes (id, comercio_id, nombre, codigo, domicilio)
values (
  '0193a000-0000-7000-8000-000000000301',
  '0193a000-0000-7000-8000-000000000001',
  'Medrano',
  'MED',
  'Av. Medrano 951, CABA'
)
on conflict (id) do nothing;

insert into public.cajas (id, comercio_id, sede_id, nombre, numero)
values (
  '0193a000-0000-7000-8000-000000000101',
  '0193a000-0000-7000-8000-000000000001',
  '0193a000-0000-7000-8000-000000000301',
  'Caja 1',
  1
)
on conflict (id) do nothing;

-- Cajero solo-PIN (PIN de prueba: 4826), hash bcrypt $2a$ de pgcrypto (lo valida el crate bcrypt de la app).
insert into public.perfiles (id, comercio_id, nombre, rol, pin_hash)
values (
  '0193a000-0000-7000-8000-000000000201',
  '0193a000-0000-7000-8000-000000000001',
  'Cajero Demo',
  'cajero',
  extensions.crypt('4826', extensions.gen_salt('bf', 10))
)
on conflict (id) do nothing;

-- El cajero demo entra en la sede Medrano.
insert into public.perfil_sedes (id, comercio_id, perfil_id, sede_id)
values (
  '0193a000-0000-7000-8000-000000000401',
  '0193a000-0000-7000-8000-000000000001',
  '0193a000-0000-7000-8000-000000000201',
  '0193a000-0000-7000-8000-000000000301'
)
on conflict (id) do nothing;
