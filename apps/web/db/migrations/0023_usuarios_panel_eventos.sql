ALTER TYPE "public"."tipo_evento_panel" ADD VALUE 'usuario_editado' BEFORE 'usuario_desactivado';--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_panel" ADD VALUE 'usuario_eliminado' BEFORE 'usuario_desactivado';--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_panel" ADD VALUE 'usuario_clave_cambiada';