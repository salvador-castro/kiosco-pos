-- Datos fiscales por sede: cada sede puede ser un contribuyente distinto (su razón social,
-- CUIT, condición frente al IVA y punto de venta de ARCA). Todos opcionales: una sede sin
-- CUIT propio emite con los datos del comercio. El certificado de ARCA va por CUIT, en el
-- servidor (Fase 3). Idempotente.

alter table public.sedes
  add column if not exists razon_social text
    check (razon_social is null or length(trim(razon_social)) > 0),
  add column if not exists cuit text check (cuit is null or cuit ~ '^\d{11}$'),
  add column if not exists condicion_iva public.condicion_iva,
  add column if not exists inicio_actividades date,
  add column if not exists punto_venta integer check (punto_venta between 1 and 99998);

comment on column public.sedes.cuit is
  'CUIT del emisor de esta sede (11 dígitos). NULL: emite con los datos del comercio.';
comment on column public.sedes.punto_venta is
  'Punto de venta de ARCA de tipo web services (RECE) de esta sede.';
