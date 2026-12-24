ALTER TYPE "public"."tipo_evento_panel" ADD VALUE 'sede_editada' BEFORE 'caja_creada';--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_panel" ADD VALUE 'caja_editada' BEFORE 'caja_vinculada';--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_panel" ADD VALUE 'caja_eliminada' BEFORE 'caja_vinculada';