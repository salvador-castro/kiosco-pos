-- =============================================================================
-- Turnos por empleado (Fase 1, bloque 7): eventos nuevos.
--   turno_cierre_forzado: un encargado/dueño/admin cerró el turno de otro usuario
--                         (detalle: dueño del turno, montos; autorizado_por si lo hizo
--                         un cajero con PIN de encargado).
--   retiro_autorizado:    retiro de efectivo de un cajero con PIN de encargado.
-- Las tablas de turnos se crean en Supabase en la F2.1 (hoy solo existen en SQLite).
-- Idempotente.
-- =============================================================================

alter type public.tipo_evento_seguridad add value if not exists 'turno_cierre_forzado';
alter type public.tipo_evento_seguridad add value if not exists 'retiro_autorizado';
