import { Delete } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface PinPadProps {
  /** Receives the typed PIN; the pad clears itself after submitting. */
  onSubmit(pin: string): void
  /** Called on every change (e.g. to clear the previous error message). */
  onInput?: () => void
  onCancel?: () => void
  /** Length range of the selected perfil's role (`PIN_LARGO`). */
  minLength?: number
  maxLength?: number
  disabled?: boolean
  /** Listen to the physical keyboard (digits, Backspace, Enter, Esc) on the window. */
  capturarTeclado?: boolean
}

const TECLAS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const

/**
 * Numeric PIN entry: on-screen keypad + physical keyboard. Never renders the digits.
 *
 * The value lives in a ref updated synchronously in each key handler: a fast typist (or
 * Enter right after the last digit) can fire several keydowns before React re-renders,
 * and reading the value from render state would silently drop digits.
 */
export function PinPad({
  onSubmit,
  onInput,
  onCancel,
  minLength = 4,
  maxLength = 8,
  disabled = false,
  capturarTeclado = true,
}: PinPadProps) {
  const [value, setValue] = useState('')
  const valueRef = useRef('')
  const props = useRef({ onSubmit, onInput, onCancel, minLength, maxLength, disabled })
  useEffect(() => {
    props.current = { onSubmit, onInput, onCancel, minLength, maxLength, disabled }
  })

  const set = (v: string) => {
    valueRef.current = v
    setValue(v)
    props.current.onInput?.()
  }
  const agregar = (d: string) => {
    const { disabled, maxLength } = props.current
    if (!disabled && valueRef.current.length < maxLength) set(valueRef.current + d)
  }
  const borrar = () => {
    if (!props.current.disabled) set(valueRef.current.slice(0, -1))
  }
  const enviar = () => {
    const pin = valueRef.current
    // Too short can't be valid: don't spend one of the terminal's attempts on it.
    if (props.current.disabled || pin.length < props.current.minLength) return
    valueRef.current = ''
    setValue('')
    props.current.onSubmit(pin)
  }
  const handlers = useRef({ agregar, borrar, enviar })
  useEffect(() => {
    handlers.current = { agregar, borrar, enviar }
  })

  useEffect(() => {
    if (!capturarTeclado) return
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return
      const h = handlers.current
      if (/^\d$/.test(e.key)) h.agregar(e.key)
      else if (e.key === 'Backspace') h.borrar()
      else if (e.key === 'Enter') h.enviar()
      else if (e.key === 'Escape' && props.current.onCancel) props.current.onCancel()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [capturarTeclado])

  return (
    <div className="flex flex-col items-center gap-5">
      <div
        className="flex h-6 items-center gap-3"
        role="status"
        aria-label={`${value.length} dígitos ingresados`}
      >
        {Array.from({ length: Math.max(value.length, minLength) }, (_, i) => (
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
        <Tecla onClick={enviar} disabled={disabled || value.length < minLength} variant="default">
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
