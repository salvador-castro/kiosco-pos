import { APP_NAME, can, formatARS, newId, precioDesdeMargen } from '@kiosco/shared'
import { invoke } from '@tauri-apps/api/core'
import { Monitor, Moon, Sun } from 'lucide-react'
import { ThemeProvider, useTheme } from 'next-themes'
import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Toaster } from '@/components/ui/sonner'
import { db, dbInfo, type DbInfo } from '@/db/client'
import { perfiles } from '@/db/schema'

interface AppInfo {
  version: string
  os: string
  arch: string
}

type Check<T> =
  { estado: 'cargando' } | { estado: 'ok'; valor: T } | { estado: 'error'; error: string }

const isTauri = '__TAURI_INTERNALS__' in window

function useCheck<T>(fn: () => Promise<T>): Check<T> {
  const [check, setCheck] = useState<Check<T>>({ estado: 'cargando' })
  useEffect(() => {
    fn()
      .then((valor) => setCheck({ estado: 'ok', valor }))
      .catch((e: unknown) => setCheck({ estado: 'error', error: String(e) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return check
}

function ThemeToggle() {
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

function Estado<T>({ check, render }: { check: Check<T>; render: (v: T) => string }) {
  if (check.estado === 'cargando') return <Badge variant="secondary">Verificando…</Badge>
  if (check.estado === 'error') return <Badge variant="destructive">{check.error}</Badge>
  return <Badge>{render(check.valor)}</Badge>
}

function Diagnostico() {
  const rust = useCheck<AppInfo>(() =>
    isTauri ? invoke<AppInfo>('app_info') : Promise.reject(new Error('Fuera de Tauri')),
  )
  const sqlite = useCheck<DbInfo & { perfiles: number }>(async () => {
    if (!isTauri) throw new Error('Fuera de Tauri')
    const info = await dbInfo()
    return { ...info, perfiles: await db.$count(perfiles) }
  })

  const precio = precioDesdeMargen(100_000, 3_500, { paso: 5_000 })

  return (
    <div className="grid gap-4 md:grid-cols-3">
      <Card>
        <CardHeader>
          <CardTitle>Rust (Tauri)</CardTitle>
          <CardDescription>Comando nativo app_info</CardDescription>
        </CardHeader>
        <CardContent>
          <Estado check={rust} render={(i) => `v${i.version} · ${i.os}/${i.arch}`} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>SQLite local</CardTitle>
          <CardDescription>rusqlite + Drizzle · migraciones al iniciar</CardDescription>
        </CardHeader>
        <CardContent>
          <Estado
            check={sqlite}
            render={(i) =>
              `SQLite ${i.sqlite_version} · esquema v${i.schema_version} · ${i.perfiles} perfiles`
            }
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Paquete shared</CardTitle>
          <CardDescription>Precios en centavos, permisos y UUID v7</CardDescription>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          <p>Costo $1.000 + 35% → {formatARS(precio)}</p>
          <p>Cajero puede anular: {can({ rol: 'cajero' }, 'venta.anular') ? 'sí' : 'no'}</p>
          <p className="truncate font-mono text-xs text-muted-foreground">{newId()}</p>
        </CardContent>
      </Card>
    </div>
  )
}

export default function App() {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <div className="min-h-screen bg-background text-foreground">
        <header className="flex items-center justify-between border-b px-6 py-3">
          <h1 className="text-lg font-semibold">{APP_NAME}</h1>
          <ThemeToggle />
        </header>
        <main className="mx-auto max-w-5xl space-y-4 p-6">
          <p className="text-muted-foreground">
            Fase 0: verificación del entorno. La pantalla de caja llega en la Fase 1.
          </p>
          <Diagnostico />
        </main>
        <Toaster />
      </div>
    </ThemeProvider>
  )
}
