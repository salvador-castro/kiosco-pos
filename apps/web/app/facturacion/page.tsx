'use client'

import { formatARS, formatCuit, NOMBRE_COMPROBANTE, type TipoComprobante } from '@kiosco/shared'
import { useCallback, useEffect, useState } from 'react'
import { Encabezado, useMe } from '@/components/panel/encabezado'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { api, mensajeDeError } from '@/lib/cliente'

type Ambiente = 'homologacion' | 'produccion'
interface Estado {
  ambiente: Ambiente
  certificados: { cuit: string; ambiente: Ambiente; sujeto: string; validoHasta: string }[]
  sedes: {
    id: string
    nombre: string
    cuit: string | null
    puntoVenta: number | null
    facturacionDesde: string | null
    faltan: string[]
  }[]
  conteo: { autorizados: number; pendientes: number; rechazados: number }
  problemas: {
    id: string
    tipo: number
    estado: 'pendiente' | 'en_proceso' | 'rechazado'
    total: number
    observaciones: string | null
    intentos: number
    creado: string
    sede: string
    caja: string
    venta: number
  }[]
}

const AMBIENTE_LABEL: Record<Ambiente, string> = {
  homologacion: 'Homologación (pruebas)',
  produccion: 'Producción (facturas reales)',
}
const fecha = (iso: string) => new Date(iso).toLocaleString('es-AR')
const diasHasta = (iso: string) => Math.floor((new Date(iso).getTime() - Date.now()) / 86_400_000)

export default function FacturacionPage() {
  const { me, error } = useMe()
  const [estado, setEstado] = useState<Estado | null>(null)
  const [errorCarga, setErrorCarga] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    try {
      setEstado(await api<Estado>('/api/arca'))
      setErrorCarga(null)
    } catch (e) {
      setErrorCarga(mensajeDeError(e))
    }
  }, [])

  useEffect(() => {
    if (!me) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void cargar()
  }, [me, cargar])

  if (error) return <p className="p-6 text-destructive">{error}</p>
  if (!me) return <p className="p-6 text-muted-foreground">Cargando…</p>
  const puede = me.permisos.includes('arca.configurar')

  async function accion(fn: () => Promise<unknown>, ok: string) {
    setAviso(null)
    try {
      await fn()
      setAviso(ok)
      await cargar()
    } catch (e) {
      setAviso(mensajeDeError(e))
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 p-6">
      <Encabezado me={me} />
      {errorCarga && <p className="text-sm text-destructive">{errorCarga}</p>}
      {aviso && <p className="text-sm">{aviso}</p>}
      {estado && (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2">
                Facturación electrónica
                <Badge variant={estado.ambiente === 'produccion' ? 'default' : 'outline'}>
                  {AMBIENTE_LABEL[estado.ambiente]}
                </Badge>
              </CardTitle>
              <CardDescription>
                {estado.conteo.autorizados} autorizados · {estado.conteo.pendientes} pendientes ·{' '}
                {estado.conteo.rechazados} rechazados. Las ventas se facturan solas al llegar al
                servidor; las que se hicieron sin internet, cuando vuelve.
              </CardDescription>
            </CardHeader>
            {puede && (
              <CardContent>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const otro: Ambiente =
                      estado.ambiente === 'produccion' ? 'homologacion' : 'produccion'
                    if (
                      otro === 'produccion' &&
                      !window.confirm(
                        'En producción cada venta genera una factura real ante ARCA. ¿Pasar a producción?',
                      )
                    )
                      return
                    void accion(
                      () => api('/api/arca/ambiente', { body: { ambiente: otro } }),
                      `Ambiente: ${AMBIENTE_LABEL[otro]}`,
                    )
                  }}
                >
                  Pasar a {estado.ambiente === 'produccion' ? 'homologación' : 'producción'}
                </Button>
              </CardContent>
            )}
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Sedes</CardTitle>
              <CardDescription>
                Al activar una sede, se facturan las ventas desde ese momento. Para pasar del
                sistema anterior, activala con el sistema anterior ya apagado.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {estado.sedes.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center gap-3 border-b pb-3">
                  <div className="min-w-48 flex-1">
                    <div className="font-medium">{s.nombre}</div>
                    <div className="text-xs text-muted-foreground">
                      {s.cuit ? `CUIT ${formatCuit(s.cuit)}` : 'Sin CUIT'}
                      {s.puntoVenta ? ` · Punto de venta ${s.puntoVenta}` : ''}
                    </div>
                    {s.faltan.length > 0 && (
                      <div className="text-xs text-destructive">Falta: {s.faltan.join(', ')}</div>
                    )}
                  </div>
                  {s.facturacionDesde ? (
                    <Badge>Factura desde {fecha(s.facturacionDesde)}</Badge>
                  ) : (
                    <Badge variant="secondary">No factura</Badge>
                  )}
                  {puede && (
                    <Button
                      size="sm"
                      variant={s.facturacionDesde ? 'outline' : 'default'}
                      disabled={!s.facturacionDesde && s.faltan.length > 0}
                      onClick={() => {
                        const activa = !s.facturacionDesde
                        if (
                          activa &&
                          !window.confirm(
                            `Desde ahora, cada venta de ${s.nombre} se factura ante ARCA (${AMBIENTE_LABEL[estado.ambiente]}). ¿Activar?`,
                          )
                        )
                          return
                        void accion(
                          () => api(`/api/arca/sedes/${s.id}`, { body: { activa } }),
                          activa ? `${s.nombre} factura desde ahora` : `${s.nombre} ya no factura`,
                        )
                      }}
                    >
                      {s.facturacionDesde ? 'Dejar de facturar' : 'Activar'}
                    </Button>
                  )}
                </div>
              ))}
              <p className="text-xs text-muted-foreground">
                CUIT, condición frente al IVA y punto de venta se cargan en la app de la caja (Sedes
                y cajas → Datos fiscales).
              </p>
            </CardContent>
          </Card>

          <Certificados estado={estado} puede={puede} alGuardar={cargar} />

          <Card>
            <CardHeader>
              <CardTitle>Comprobantes a revisar</CardTitle>
              <CardDescription>
                Pendientes (sin internet o ARCA caído: se reintentan solos) y rechazados por ARCA.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {estado.problemas.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nada para revisar.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-muted-foreground">
                      <tr>
                        <th className="py-1 font-normal">Fecha</th>
                        <th className="py-1 font-normal">Dónde</th>
                        <th className="py-1 font-normal">Comprobante</th>
                        <th className="py-1 text-right font-normal">Total</th>
                        <th className="py-1 font-normal">Estado</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {estado.problemas.map((p) => (
                        <tr key={p.id} className="border-t align-top">
                          <td className="py-1.5">{fecha(p.creado)}</td>
                          <td className="py-1.5">
                            {p.sede} · {p.caja} · venta {p.venta}
                          </td>
                          <td className="py-1.5">
                            {NOMBRE_COMPROBANTE[p.tipo as TipoComprobante]}
                          </td>
                          <td className="py-1.5 text-right tabular-nums">{formatARS(p.total)}</td>
                          <td className="py-1.5">
                            <Badge variant={p.estado === 'rechazado' ? 'destructive' : 'outline'}>
                              {p.estado === 'rechazado' ? 'Rechazado' : 'Pendiente'}
                            </Badge>
                            {p.observaciones && (
                              <div className="mt-1 max-w-80 text-xs text-muted-foreground">
                                {p.observaciones}
                              </div>
                            )}
                          </td>
                          <td className="py-1.5">
                            {puede && p.estado === 'rechazado' && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  void accion(
                                    () =>
                                      api(`/api/arca/comprobantes/${p.id}/reintentar`, {
                                        body: {},
                                      }),
                                    'Vuelve a la cola',
                                  )
                                }
                              >
                                Reintentar
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </main>
  )
}

function Certificados({
  estado,
  puede,
  alGuardar,
}: {
  estado: Estado
  puede: boolean
  alGuardar: () => Promise<void>
}) {
  const [cert, setCert] = useState<string | null>(null)
  const [key, setKey] = useState<string | null>(null)
  const [ambiente, setAmbiente] = useState<Ambiente>(estado.ambiente)
  const [msg, setMsg] = useState<string | null>(null)
  const leer = (f: File | undefined, set: (t: string | null) => void) => {
    if (!f) return set(null)
    void f.text().then(set)
  }
  async function subir() {
    if (!cert || !key) return setMsg('Elegí el certificado (.crt) y la clave (.key)')
    try {
      const r = await api<{ cuit: string; validoHasta: string }>('/api/arca/certificado', {
        body: { certPem: cert, keyPem: key, ambiente },
      })
      setMsg(`Certificado de ${formatCuit(r.cuit)} cargado (vence ${fecha(r.validoHasta)})`)
      await alGuardar()
    } catch (e) {
      setMsg(mensajeDeError(e))
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Certificados de ARCA</CardTitle>
        <CardDescription>
          Uno por CUIT y ambiente. La clave privada se guarda cifrada en el servidor y no se puede
          descargar.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {estado.certificados.length === 0 && (
          <p className="text-sm text-muted-foreground">Todavía no hay certificados.</p>
        )}
        {estado.certificados.map((c) => {
          const dias = diasHasta(c.validoHasta)
          return (
            <div key={`${c.cuit}-${c.ambiente}`} className="text-sm">
              <span className="font-medium">CUIT {formatCuit(c.cuit)}</span> ·{' '}
              {AMBIENTE_LABEL[c.ambiente]} · vence {fecha(c.validoHasta)}{' '}
              {dias < 30 && <Badge variant="destructive">Vence en {dias} días</Badge>}
              <div className="text-xs text-muted-foreground">{c.sujeto}</div>
            </div>
          )
        })}
        {puede && (
          <div className="grid gap-3 border-t pt-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="crt">Certificado (.crt)</Label>
              <input
                id="crt"
                type="file"
                accept=".crt,.pem,.cer"
                onChange={(e) => leer(e.target.files?.[0], setCert)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="key">Clave privada (.key)</Label>
              <input
                id="key"
                type="file"
                accept=".key,.pem"
                onChange={(e) => leer(e.target.files?.[0], setKey)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="amb">Ambiente</Label>
              <select
                id="amb"
                className="h-9 rounded-md border bg-transparent px-2 text-sm"
                value={ambiente}
                onChange={(e) => setAmbiente(e.target.value as Ambiente)}
              >
                <option value="homologacion">{AMBIENTE_LABEL.homologacion}</option>
                <option value="produccion">{AMBIENTE_LABEL.produccion}</option>
              </select>
            </div>
            <Button className="self-start" onClick={() => void subir()}>
              Cargar certificado
            </Button>
            {msg && <p className="text-sm sm:col-span-3">{msg}</p>}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
