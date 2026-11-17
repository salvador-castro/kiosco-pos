import { Delete } from 'lucide-react'
import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface PinPadProps {
  value: string
  onChange(value: string): void
  onSubmit(): void
  onCancel?: () => void
  maxLength?: number
  disabled?: boolean
  /** Listen to the physical keyboard (digits, Backspace, Enter, Esc) on the window. */
  capturarTeclado?: boolean
}

const TECLAS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const

/** Numeric PIN entry: on-screen keypad + physical keyboard. Never renders the digits. */
export function PinPad({
  value,
  onChange,
  onSubmit,
  onCancel,
  maxLength = 8,
  disabled = false,
  capturarTeclado = true,
}: PinPadProps) {
  const agregar = (d: string) => {
    if (!disabled && value.length < maxLength) onChange(value + d)
  }
  const borrar = () => !disabled && onChange(value.slice(0, -1))
  const enviar = () => !disabled && value.length > 0 && onSubmit()

  useEffect(() => {
    if (!capturarTeclado) return
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return
      if (/^\d$/.test(e.key)) agregar(e.key)
      else if (e.key === 'Backspace') borrar()
      else if (e.key === 'Enter') enviar()
      else if (e.key === 'Escape' && onCancel) onCancel()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="flex flex-col items-center gap-5">
      <div
        className="flex h-6 items-center gap-3"
        role="status"
        aria-label={`${value.length} dígitos ingresados`}
      >
        {Array.from({ length: Math.max(value.length, 4) }, (_, i) => (
          <span
            key={i}
            className={cn(
              'size-3.5 rounded-full border-2 border-foreground/40 transition-colors',
              i < value.length && 'border-foreground bg-foreground',
            )}
          />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2.5">
        {TECLAS.map((d) => (
          <Tecla key={d} onClick={() => agregar(d)} disabled={disabled}>
            {d}
          </Tecla>
        ))}
        <Tecla
          onClick={borrar}
          disabled={disabled || value.length === 0}
          variant="ghost"
          aria-label="Borrar"
        >
          <Delete className="size-6" />
        </Tecla>
        <Tecla onClick={() => agregar('0')} disabled={disabled}>
          0
        </Tecla>
        <Tecla onClick={enviar} disabled={disabled || value.length === 0} variant="default">
          OK
        </Tecla>
      </div>
    </div>
  )
}

function Tecla({ variant = 'outline', className, ...props }: React.ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      variant={variant}
      tabIndex={-1}
      className={cn('size-16 text-2xl font-medium tabular-nums', className)}
      {...props}
    />
  )
}
