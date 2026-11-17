-- =============================================================================
-- Auditoría de la gestión de usuarios en eventos_seguridad (Fase 1, bloque 3).
--
-- perfil_id = quien hizo el cambio (admin); detalle.usuario_id = el usuario afectado.
-- detalle también lleva nombre y, según el caso, rol_anterior / rol_nuevo.
-- Sincronizado con TIPOS_EVENTO_SEGURIDAD (packages/shared/src/pin.ts).
-- =============================================================================

alter type public.tipo_evento_seguridad add value if not exists 'usuario_alta';
alter type public.tipo_evento_seguridad add value if not exists 'usuario_rol_cambiado';
alter type public.tipo_evento_seguridad add value if not exists 'usuario_desactivado';
alter type public.tipo_evento_seguridad add value if not exists 'usuario_reactivado';
alter type public.tipo_evento_seguridad add value if not exists 'pin_reseteado';
