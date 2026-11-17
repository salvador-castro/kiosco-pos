import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

/** Label + control + error/hint, the layout of every form field. */
export function Campo({
  id,
  label,
  error,
  ayuda,
  className,
  children,
}: {
  id: string
  label: string
  error?: string | undefined
  ayuda?: React.ReactNode
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : (
        ayuda && <p className="text-xs text-muted-foreground">{ayuda}</p>
      )}
    </div>
  )
}
