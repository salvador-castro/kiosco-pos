-- =============================================================================
-- Auditoría de caja en eventos_seguridad (PROJECT_SPEC §4 "Reglas de caja").
--
-- Cada ítem quitado (F8), venta cancelada (Esc), cambio de precio (F9) y descuento (F6)
-- se registra con usuario, producto, cantidad, monto y quién autorizó.
-- Cantidades en milésimas y montos en centavos dentro de `detalle`.
-- =============================================================================

alter type public.tipo_evento_seguridad add value if not exists 'item_quitado';
alter type public.tipo_evento_seguridad add value if not exists 'venta_cancelada';
alter type public.tipo_evento_seguridad add value if not exists 'precio_modificado';
alter type public.tipo_evento_seguridad add value if not exists 'descuento_aplicado';

-- Encargado/admin que autorizó con su PIN (null si no requirió autorización).
alter table public.eventos_seguridad
  add column if not exists autorizado_por uuid references public.perfiles (id) on delete set null;

create index if not exists eventos_seguridad_perfil_idx
  on public.eventos_seguridad (comercio_id, perfil_id, ocurrido_en desc);
