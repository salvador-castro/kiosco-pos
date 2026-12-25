'use client'

import {
  CONDICION_IVA_LABEL,
  CONDICIONES_IVA,
  formatARS,
  formatCuit,
  NOMBRE_COMPROBANTE,
  type TipoComprobante,
} from '@kiosco/shared'
import { useCallback, useEffect, useState } from 'react'
import { useMe } from '@/components/panel/encabezado'
import { Shell } from '@/components/panel/shell'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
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
    razonSocial: string | null
    condicionIva: string | null
    inicioActividades: string | null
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
  const [fiscalDe, setFiscalDe] = useState<string | null>(null)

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
    <Shell me={me} titulo="Facturación">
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
                <div key={s.id} className="flex flex-col gap-2 border-b pb-3">
                  <div className="flex flex-wrap items-center gap-3">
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
                    {puede && s.faltan.length > 0 && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setFiscalDe((v) => (v === s.id ? null : s.id))}
                      >
                        {fiscalDe === s.id ? 'Cancelar' : 'Cargar datos fiscales'}
                      </Button>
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
                            activa
                              ? `${s.nombre} factura desde ahora`
                              : `${s.nombre} ya no factura`,
                          )
                        }}
                      >
                        {s.facturacionDesde ? 'Dejar de facturar' : 'Activar'}
                      </Button>
                    )}
                  </div>
                  {fiscalDe === s.id && (
                    <FiscalSede
                      sede={s}
                      certificados={estado.certificados}
                      esAdmin={puede}
                      onHecho={() => {
                        setFiscalDe(null)
                        setAviso(`Datos fiscales de ${s.nombre} guardados`)
                        void cargar()
                      }}
                    />
                  )}
                </div>
              ))}
              <p className="text-xs text-muted-foreground">
                También podés cargar estos datos en Sedes y cajas → Datos fiscales.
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
    </Shell>
  )
}

/** Inline fiscal-data editor for a sede, shown next to its "Falta…" on Facturación. */
interface DatosFiscalesArca {
  puntosVenta: number[]
  razonSocial: string | null
  condicionIva: string | null
  inicioActividades: string | null
  padron: 'ok' | 'no_autorizado' | 'error'
  aviso: string | null
}

function FiscalSede({
  sede,
  certificados,
  esAdmin,
  onHecho,
}: {
  sede: Estado['sedes'][number]
  certificados: Estado['certificados']
  esAdmin: boolean
  onHecho: () => void
}) {
  // One CUIT per loaded certificate: the sede invoices with the CUIT you pick here.
  const cuitsDisponibles = [...new Set(certificados.map((c) => c.cuit))]
  const [razonSocial, setRazonSocial] = useState(sede.razonSocial ?? '')
  const [cuit, setCuit] = useState(sede.cuit ?? cuitsDisponibles[0] ?? '')
  const [condicionIva, setCondicionIva] = useState(sede.condicionIva ?? '')
  const [puntoVenta, setPuntoVenta] = useState(sede.puntoVenta ? String(sede.puntoVenta) : '')
  const [inicioActividades, setInicio] = useState(sede.inicioActividades ?? '')
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [trayendo, setTrayendo] = useState(false)
  const [avisoArca, setAvisoArca] = useState<string | null>(null)

  // Authenticate in the chosen certificate's own environment, not the comercio's current one.
  const ambiente = certificados.find((c) => c.cuit === cuit)?.ambiente

  async function traerDeArca() {
    if (!cuit || !ambiente) {
      setAvisoArca('Elegí primero el CUIT de un certificado cargado.')
      return
    }
    setAvisoArca(null)
    setError(null)
    setTrayendo(true)
    try {
      const d = await api<DatosFiscalesArca>(
        `/api/arca/autocompletar?cuit=${encodeURIComponent(cuit)}&ambiente=${ambiente}`,
      )
      if (d.razonSocial) setRazonSocial(d.razonSocial)
      if (d.condicionIva) setCondicionIva(d.condicionIva)
      if (d.inicioActividades) setInicio(d.inicioActividades)
      if (d.puntosVenta.length === 1) setPuntoVenta(String(d.puntosVenta[0]))
      else if (d.puntosVenta.length > 1 && !d.puntosVenta.includes(Number(puntoVenta)))
        setPuntoVenta(String(d.puntosVenta[0]))

      const partes: string[] = []
      if (d.aviso) partes.push(`Puntos de venta: ${d.aviso}`)
      else if (d.puntosVenta.length === 0)
        partes.push('ARCA no devolvió puntos de venta habilitados.')
      else if (d.puntosVenta.length > 1)
        partes.push(`Puntos de venta habilitados: ${d.puntosVenta.join(', ')} (elegí el que uses).`)
      if (d.padron === 'no_autorizado')
        partes.push(
          'Razón social, condición e inicio no se pudieron traer: el certificado no está habilitado para el padrón (constancia de inscripción) en ARCA. Completalos a mano o habilitá ese servicio.',
        )
      else if (d.padron === 'error')
        partes.push(
          'No se pudo consultar el padrón; completá razón social, condición e inicio a mano.',
        )
      setAvisoArca(partes.length ? partes.join(' ') : 'Datos traídos de ARCA. Revisá y guardá.')
    } catch (err) {
      setError(mensajeDeError(err))
    } finally {
      setTrayendo(false)
    }
  }

  async function guardar(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setEnviando(true)
    try {
      await api(`/api/sedes/${sede.id}/fiscal`, {
        method: 'PATCH',
        body: {
          razonSocial,
          cuit,
          condicionIva,
          inicioActividades: inicioActividades || null,
          puntoVenta,
        },
      })
      onHecho()
    } catch (err) {
      setError(mensajeDeError(err))
    } finally {
      setEnviando(false)
    }
  }

  return (
    <form
      className="grid gap-3 rounded-lg border bg-background p-3 sm:grid-cols-2"
      onSubmit={(e) => void guardar(e)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
        <p className="text-xs text-muted-foreground">
          Datos del emisor para facturar en esta sede. Elegí con qué CUIT factura (de los
          certificados cargados).
        </p>
        {esAdmin && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={trayendo || !ambiente}
            onClick={() => void traerDeArca()}
          >
            {trayendo ? 'Trayendo…' : 'Traer de ARCA'}
          </Button>
        )}
      </div>
      {avisoArca && <p className="text-xs text-muted-foreground sm:col-span-2">{avisoArca}</p>}
      <div className="flex flex-col gap-1">
        <Label className="text-xs">Razón social</Label>
        <Input value={razonSocial} onChange={(e) => setRazonSocial(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1">
        <Label className="text-xs">CUIT (certificado)</Label>
        {cuitsDisponibles.length > 0 ? (
          <select
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            value={cuit}
            onChange={(e) => setCuit(e.target.value)}
          >
            {!cuitsDisponibles.includes(cuit) && <option value="">Elegí un CUIT</option>}
            {cuitsDisponibles.map((c) => (
              <option key={c} value={c}>
                {formatCuit(c)}
              </option>
            ))}
          </select>
        ) : (
          <Input
            inputMode="numeric"
            value={cuit}
            onChange={(e) => setCuit(e.target.value)}
            placeholder="Cargá primero un certificado"
          />
        )}
      </div>
      <div className="flex flex-col gap-1">
        <Label className="text-xs">Condición frente al IVA</Label>
        <select
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          value={condicionIva}
          onChange={(e) => setCondicionIva(e.target.value)}
        >
          <option value="">Sin especificar</option>
          {CONDICIONES_IVA.map((c) => (
            <option key={c} value={c}>
              {CONDICION_IVA_LABEL[c]}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <Label className="text-xs">Punto de venta</Label>
        <Input
          inputMode="numeric"
          value={puntoVenta}
          onChange={(e) => setPuntoVenta(e.target.value)}
          placeholder="1"
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label className="text-xs">Inicio de actividades</Label>
        <Input type="date" value={inicioActividades} onChange={(e) => setInicio(e.target.value)} />
      </div>
      <div className="flex items-end gap-2">
        <Button type="submit" size="sm" disabled={enviando}>
          Guardar
        </Button>
      </div>
      {error && <p className="text-sm text-destructive sm:col-span-2">{error}</p>}
    </form>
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
  async function eliminar(c: Estado['certificados'][number]) {
    if (
      !window.confirm(
        `¿Eliminar el certificado de ${formatCuit(c.cuit)} (${AMBIENTE_LABEL[c.ambiente]})? Una sede que facture con ese CUIT dejará de poder hacerlo hasta cargar otro.`,
      )
    )
      return
    try {
      await api(`/api/arca/certificado?cuit=${encodeURIComponent(c.cuit)}&ambiente=${c.ambiente}`, {
        method: 'DELETE',
      })
      setMsg(`Certificado de ${formatCuit(c.cuit)} eliminado`)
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
            <div key={`${c.cuit}-${c.ambiente}`} className="flex items-start gap-3 text-sm">
              <div className="flex-1">
                <span className="font-medium">CUIT {formatCuit(c.cuit)}</span> ·{' '}
                {AMBIENTE_LABEL[c.ambiente]} · vence {fecha(c.validoHasta)}{' '}
                {dias < 30 && <Badge variant="destructive">Vence en {dias} días</Badge>}
                <div className="text-xs text-muted-foreground">{c.sujeto}</div>
              </div>
              {puede && (
                <Button size="sm" variant="ghost" onClick={() => void eliminar(c)}>
                  Eliminar
                </Button>
              )}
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
