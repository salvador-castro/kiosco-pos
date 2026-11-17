import { Monitor, Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { Button } from '@/components/ui/button'

export function ThemeToggle() {
  const { theme, setTheme } = useTheme()
  const siguiente = theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light'
  const Icono = theme === 'light' ? Sun : theme === 'dark' ? Moon : Monitor
  return (
    <Button
      variant="outline"
      size="icon"
      onClick={() => setTheme(siguiente)}
      aria-label="Cambiar tema"
    >
      <Icono />
    </Button>
  )
}
