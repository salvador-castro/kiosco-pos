-- Datos fiscales opcionales en comercios.
-- El asistente de primer arranque ya no los pide: la condición frente al IVA (y el CUIT)
-- varía según el cliente y la configura el admin junto con ARCA (Fase 3).
-- El check de formato del CUIT sigue vigente cuando hay valor (un NULL lo pasa) y el
-- índice único parcial por CUIT admite varios NULL.
-- Idempotente: drop not null no falla si la columna ya admite NULL.

alter table public.comercios alter column cuit drop not null;
alter table public.comercios alter column condicion_iva drop not null;

comment on column public.comercios.cuit is
  'CUIT sin guiones (11 dígitos). NULL hasta que el admin configure los datos fiscales.';
comment on column public.comercios.condicion_iva is
  'Condición frente al IVA del emisor. NULL hasta que el admin configure ARCA.';
