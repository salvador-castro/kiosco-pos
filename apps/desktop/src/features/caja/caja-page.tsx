import { can, formatARS, newId, precioDesdeMargen } from '@kiosco/shared'
import { invoke } from '@tauri-apps/api/core'
import { ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { db, dbInfo, type DbInfo } from '@/db/client'
import { perfiles } from '@/db/schema'
import { solicitarAutorizacion } from '@/features/autorizacion/solicitud'

/** Placeholder until the cash register screen (Fase 1, bloque 4). */
export function CajaPage() {
  const probarAutorizacion = async () => {
    const p = await solicitarAutorizacion('Prueba: autorizar una acción de encargado.')
    if (p) toast.success(`Autorizado por ${p.nombre}`)
    else toast('Autorización cancelada')
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-6">
      <p className="text-muted-foreground">
        La pantalla de caja llega en el bloque 4 de la Fase 1.
      </p>
      <Button variant="outline" onClick={() => void probarAutorizacion()}>
        <ShieldCheck /> Probar autorización de encargado
      </Button>
      <Diagnostico />
    </div>
  )
}

interface AppInfo {
  version: string
  os: string
  arch: string
}

type Check<T> =
  { estado: 'cargando' } | { estado: 'ok'; valor: T } | { estado: 'error'; error: string }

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

function Estado<T>({ check, render }: { check: Check<T>; render: (v: T) => string }) {
  if (check.estado === 'cargando') return <Badge variant="secondary">Verificando…</Badge>
  if (check.estado === 'error') return <Badge variant="destructive">{check.error}</Badge>
  return <Badge>{render(check.valor)}</Badge>
}

function Diagnostico() {
  const rust = useCheck<AppInfo>(() => invoke<AppInfo>('app_info'))
  const sqlite = useCheck<DbInfo & { perfiles: number }>(async () => {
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
