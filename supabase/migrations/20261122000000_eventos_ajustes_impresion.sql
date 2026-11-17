-- =============================================================================
-- Auditoría de ajustes e impresión en eventos_seguridad (Fase 1, bloque 5).
--
-- ajuste_modificado:     detalle.clave, valor_anterior, valor_nuevo (JSON como texto).
-- cajon_abierto_manual:  apertura del cajón sin venta; autorizado_por = encargado/admin.
-- ticket_reimpreso:      detalle.venta_id y número; evita "duplicar" tickets sin rastro.
-- Sincronizado con TIPOS_EVENTO_SEGURIDAD (packages/shared/src/pin.ts).
-- =============================================================================

alter type public.tipo_evento_seguridad add value if not exists 'ajuste_modificado';
alter type public.tipo_evento_seguridad add value if not exists 'cajon_abierto_manual';
alter type public.tipo_evento_seguridad add value if not exists 'ticket_reimpreso';
