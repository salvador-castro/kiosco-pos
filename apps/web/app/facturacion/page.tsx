'use client'

import {
  CONDICION_IVA_LABEL,
  CONDICIONES_IVA,
  formatARS,
  formatCuit,
  NOMBRE_COMPROBANTE,
  type TipoComprobante,
} from '@kiosco/shared'
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useMe } from '@/components/panel/encabezado'
import { Shell } from '@/components/panel/shell'
import { Campo, Select, Tabla, Td, Th } from '@/components/panel/ui'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/cliente'
import { avisar, avisarError, avisarExito, confirmar } from '@/lib/toast'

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
    ingresosBrutos: string | null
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

/** A titled panel (replaces the old Card). */
function Panel({ children }: { children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-6">
      {children}
    </section>
  )
}
function Encabezado({
  titulo,
  extra,
  children,
}: {
  titulo: string
  extra?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1">
      <h2 className="flex flex-wrap items-center gap-2 text-title font-semibold">
        {titulo}
        {extra}
      </h2>
      {children && <p className="text-muted-foreground">{children}</p>}
    </div>
  )
}
function Nota({ children }: { children: ReactNode }) {
  return <span className="text-note font-normal text-muted-foreground">{children}</span>
}

export default function FacturacionPage() {
  const { me, error } = useMe()
  const [estado, setEstado] = useState<Estado | null>(null)
  const [fiscalDe, setFiscalDe] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    try {
      setEstado(await api<Estado>('/api/arca'))
    } catch (e) {
      avisarError(e)
    }
  }, [])

  useEffect(() => {
    if (!me) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void cargar()
  }, [me, cargar])

  if (error)
    return (
      <p className="p-6 text-muted-foreground">
        No se pudo cargar la página. Actualizá e intentá de nuevo.
      </p>
    )
  if (!me) return <p className="p-6 text-muted-foreground">Cargando…</p>
  if (me.perfil.rol !== 'admin') {
    return (
      <Shell me={me} titulo="Facturación">
        <p className="text-muted-foreground">
          La facturación electrónica la configura y consulta solo el administrador.
        </p>
      </Shell>
    )
  }
  const puede = me.permisos.includes('arca.configurar')

  async function accion(fn: () => Promise<unknown>, ok: string) {
    try {
      await fn()
      await cargar()
      avisarExito(ok)
    } catch (e) {
      avisarError(e)
    }
  }

  return (
    <Shell me={me} titulo="Facturación">
      {estado && (
        <>
          <Panel>
            <Encabezado
              titulo="Facturación electrónica"
              extra={<Nota>{AMBIENTE_LABEL[estado.ambiente]}</Nota>}
            >
              {estado.conteo.autorizados} autorizados · {estado.conteo.pendientes} pendientes ·{' '}
              {estado.conteo.rechazados} rechazados.
            </Encabezado>
            {puede && (
              <Button
                variant="outline"
                className="self-start"
                onClick={async () => {
                  const otro: Ambiente =
                    estado.ambiente === 'produccion' ? 'homologacion' : 'produccion'
                  if (
                    otro === 'produccion' &&
                    !(await confirmar(
                      'En producción cada venta genera una factura real ante ARCA. ¿Pasar a producción?',
                      { confirmar: 'Pasar a producción', tono: 'normal' },
                    ))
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
            )}
          </Panel>

          <Panel>
            <Encabezado titulo="Sedes" />
            {estado.sedes.map((s) => (
              <div key={s.id} className="flex flex-col gap-2 border-b border-border pb-4">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-48 flex-1">
                    <div className="font-medium">{s.nombre}</div>
                    <div className="text-note text-muted-foreground">
                      {s.cuit ? `CUIT ${formatCuit(s.cuit)}` : 'Sin CUIT'}
                      {s.puntoVenta ? ` · Punto de venta ${s.puntoVenta}` : ''}
                    </div>
                    {s.faltan.length > 0 && (
                      <div
                        className={`text-note ${
                          s.facturacionDesde ? 'text-destructive' : 'text-muted-foreground'
                        }`}
                      >
                        {s.facturacionDesde
                          ? `Esta sede factura pero le faltan datos del emisor: ${s.faltan.join(', ')}. Completalos.`
                          : `Falta: ${s.faltan.join(', ')}`}
                      </div>
                    )}
                  </div>
                  <Nota>
                    {s.facturacionDesde
                      ? `Factura desde ${fecha(s.facturacionDesde)}`
                      : 'No factura'}
                  </Nota>
                  {puede && s.faltan.length > 0 && (
                    <Button
                      variant="outline"
                      onClick={() => setFiscalDe((v) => (v === s.id ? null : s.id))}
                    >
                      {fiscalDe === s.id ? 'Cancelar' : 'Cargar datos fiscales'}
                    </Button>
                  )}
                  {puede && (
                    <Button
                      variant={s.facturacionDesde ? 'outline' : 'default'}
                      disabled={!s.facturacionDesde && s.faltan.length > 0}
                      onClick={async () => {
                        const activa = !s.facturacionDesde
                        if (
                          activa &&
                          !(await confirmar(
                            `Desde ahora, cada venta de ${s.nombre} se factura ante ARCA (${AMBIENTE_LABEL[estado.ambiente]}). Si venías del sistema anterior, apagalo antes de activar. ¿Activar?`,
                            { confirmar: 'Activar', tono: 'normal' },
                          ))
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
                {fiscalDe === s.id && (
                  <FiscalSede
                    sede={s}
                    certificados={estado.certificados}
                    esAdmin={puede}
                    onHecho={() => {
                      setFiscalDe(null)
                      avisarExito(`Datos fiscales de ${s.nombre} guardados.`)
                      void cargar()
                    }}
                  />
                )}
              </div>
            ))}
            <Nota>También podés cargar estos datos en Sedes y cajas → Datos fiscales.</Nota>
          </Panel>

          <Certificados estado={estado} puede={puede} alGuardar={cargar} />

          <Panel>
            <Encabezado titulo="Comprobantes a revisar" />
            {estado.problemas.length === 0 ? (
              <p className="text-muted-foreground">Nada para revisar.</p>
            ) : (
              <Tabla>
                <thead>
                  <tr>
                    <Th>Fecha</Th>
                    <Th>Dónde</Th>
                    <Th>Comprobante</Th>
                    <Th className="text-right">Total</Th>
                    <Th>Estado</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {estado.problemas.map((p) => (
                    <tr key={p.id} className="align-top">
                      <Td>{fecha(p.creado)}</Td>
                      <Td>
                        {p.sede} · {p.caja} · venta {p.venta}
                      </Td>
                      <Td>{NOMBRE_COMPROBANTE[p.tipo as TipoComprobante]}</Td>
                      <Td className="text-right tabular-nums">{formatARS(p.total)}</Td>
                      <Td>
                        <Nota>{p.estado === 'rechazado' ? 'Rechazado' : 'Pendiente'}</Nota>
                        {p.observaciones && (
                          <div className="mt-1 max-w-80 text-note text-muted-foreground">
                            {p.observaciones}
                          </div>
                        )}
                      </Td>
                      <Td>
                        {puede && p.estado === 'rechazado' && (
                          <Button
                            variant="outline"
                            onClick={() =>
                              void accion(
                                () =>
                                  api(`/api/arca/comprobantes/${p.id}/reintentar`, { body: {} }),
                                'Vuelve a la cola',
                              )
                            }
                          >
                            Reintentar
                          </Button>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Tabla>
            )}
          </Panel>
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
  const [ingresosBrutos, setIngresosBrutos] = useState(sede.ingresosBrutos ?? '')
  const [puntoVenta, setPuntoVenta] = useState(sede.puntoVenta ? String(sede.puntoVenta) : '')
  const [inicioActividades, setInicio] = useState(sede.inicioActividades ?? '')
  const [errorFecha, setErrorFecha] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [trayendo, setTrayendo] = useState(false)

  // Authenticate in the chosen certificate's own environment, not the comercio's current one.
  const ambiente = certificados.find((c) => c.cuit === cuit)?.ambiente

  async function traerDeArca() {
    if (!cuit || !ambiente) {
      avisarError('Elegí primero el CUIT de un certificado cargado.')
      return
    }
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
      if (partes.length) avisar(partes.join(' '), { persistente: true })
      else avisarExito('Datos traídos de ARCA. Revisá y guardá.')
    } catch (err) {
      avisarError(err)
    } finally {
      setTrayendo(false)
    }
  }

  async function guardar(e: FormEvent) {
    e.preventDefault()
    // Inicio de actividades is required once the sede has a fiscal identity (see API).
    const tieneFiscal = !!(razonSocial.trim() || cuit.trim() || condicionIva || puntoVenta.trim())
    if (tieneFiscal && !inicioActividades.trim()) {
      setErrorFecha('Ingresá la fecha de inicio de actividades')
      return
    }
    setErrorFecha('')
    setEnviando(true)
    try {
      await api(`/api/sedes/${sede.id}/fiscal`, {
        method: 'PATCH',
        body: {
          razonSocial,
          cuit,
          condicionIva,
          ingresosBrutos,
          inicioActividades,
          puntoVenta,
        },
      })
      onHecho()
    } catch (err) {
      avisarError(err)
    } finally {
      setEnviando(false)
    }
  }

  return (
    <form
      className="grid gap-4 rounded-lg border border-border bg-background p-4 sm:grid-cols-2"
      onSubmit={(e) => void guardar(e)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
        <p className="text-note text-muted-foreground">
          Datos del emisor para facturar en esta sede. Elegí con qué CUIT factura (de los
          certificados cargados).
        </p>
        {esAdmin && (
          <Button
            type="button"
            variant="outline"
            disabled={trayendo || !ambiente}
            onClick={() => void traerDeArca()}
          >
            {trayendo ? 'Trayendo…' : 'Traer de ARCA'}
          </Button>
        )}
      </div>
      <Campo label="Razón social">
        <Input value={razonSocial} onChange={(e) => setRazonSocial(e.target.value)} />
      </Campo>
      <Campo label="CUIT (certificado)">
        {cuitsDisponibles.length > 0 ? (
          <Select value={cuit} onChange={(e) => setCuit(e.target.value)}>
            {!cuitsDisponibles.includes(cuit) && <option value="">Elegí un CUIT</option>}
            {cuitsDisponibles.map((c) => (
              <option key={c} value={c}>
                {formatCuit(c)}
              </option>
            ))}
          </Select>
        ) : (
          <Input
            inputMode="numeric"
            value={cuit}
            onChange={(e) => setCuit(e.target.value)}
            placeholder="Cargá primero un certificado"
          />
        )}
      </Campo>
      <Campo label="Condición frente al IVA">
        <Select value={condicionIva} onChange={(e) => setCondicionIva(e.target.value)}>
          <option value="">Sin especificar</option>
          {CONDICIONES_IVA.map((c) => (
            <option key={c} value={c}>
              {CONDICION_IVA_LABEL[c]}
            </option>
          ))}
        </Select>
      </Campo>
      <Campo label="Ingresos Brutos">
        <Input
          value={ingresosBrutos}
          onChange={(e) => setIngresosBrutos(e.target.value)}
          placeholder="Nº de IIBB (o CUIT si es local)"
        />
      </Campo>
      <Campo label="Punto de venta">
        <Input
          inputMode="numeric"
          value={puntoVenta}
          onChange={(e) => setPuntoVenta(e.target.value)}
          placeholder="1"
        />
      </Campo>
      <Campo label="Inicio de actividades">
        <Input
          type="date"
          value={inicioActividades}
          onChange={(e) => {
            setInicio(e.target.value)
            setErrorFecha('')
          }}
        />
        {errorFecha && <p className="mt-1 text-note text-destructive">{errorFecha}</p>}
      </Campo>
      <div className="flex items-end gap-2">
        <Button type="submit" disabled={enviando}>
          Guardar
        </Button>
      </div>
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
  const leer = (f: File | undefined, set: (t: string | null) => void) => {
    if (!f) return set(null)
    void f.text().then(set)
  }
  async function subir() {
    if (!cert || !key) return avisarError('Elegí el certificado (.crt) y la clave (.key)')
    try {
      const r = await api<{ cuit: string; validoHasta: string }>('/api/arca/certificado', {
        body: { certPem: cert, keyPem: key, ambiente },
      })
      await alGuardar()
      avisarExito(`Certificado de ${formatCuit(r.cuit)} cargado (vence ${fecha(r.validoHasta)}).`)
    } catch (e) {
      avisarError(e)
    }
  }
  async function eliminar(c: Estado['certificados'][number]) {
    if (
      !(await confirmar(
        `¿Eliminar el certificado de ${formatCuit(c.cuit)} (${AMBIENTE_LABEL[c.ambiente]})? Una sede que facture con ese CUIT dejará de poder hacerlo hasta cargar otro.`,
        { confirmar: 'Eliminar' },
      ))
    )
      return
    try {
      await api(`/api/arca/certificado?cuit=${encodeURIComponent(c.cuit)}&ambiente=${c.ambiente}`, {
        method: 'DELETE',
      })
      await alGuardar()
      avisarExito(`Certificado de ${formatCuit(c.cuit)} eliminado.`)
    } catch (e) {
      avisarError(e)
    }
  }
  return (
    <Panel>
      <Encabezado titulo="Certificados de ARCA" />
      {estado.certificados.length === 0 && (
        <p className="text-muted-foreground">Todavía no hay certificados.</p>
      )}
      {estado.certificados.map((c) => {
        const dias = diasHasta(c.validoHasta)
        return (
          <div key={`${c.cuit}-${c.ambiente}`} className="flex items-start gap-3">
            <div className="flex-1">
              <span className="font-medium">CUIT {formatCuit(c.cuit)}</span> ·{' '}
              {AMBIENTE_LABEL[c.ambiente]} · vence {fecha(c.validoHasta)}{' '}
              {dias < 30 && <Nota>Vence en {dias} días</Nota>}
              <div className="text-note text-muted-foreground">{c.sujeto}</div>
            </div>
            {puede && (
              <Button variant="ghost" onClick={() => void eliminar(c)}>
                Eliminar
              </Button>
            )}
          </div>
        )
      })}
      {puede && (
        <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-3">
          <Campo label="Certificado (.crt)" htmlFor="crt">
            <Input
              id="crt"
              type="file"
              accept=".crt,.pem,.cer"
              onChange={(e) => leer(e.target.files?.[0], setCert)}
            />
          </Campo>
          <Campo label="Clave privada (.key)" htmlFor="key">
            <Input
              id="key"
              type="file"
              accept=".key,.pem"
              onChange={(e) => leer(e.target.files?.[0], setKey)}
            />
          </Campo>
          <Campo label="Ambiente" htmlFor="amb">
            <Select
              id="amb"
              value={ambiente}
              onChange={(e) => setAmbiente(e.target.value as Ambiente)}
            >
              <option value="homologacion">{AMBIENTE_LABEL.homologacion}</option>
              <option value="produccion">{AMBIENTE_LABEL.produccion}</option>
            </Select>
          </Campo>
          <Button className="self-start" onClick={() => void subir()}>
            Cargar certificado
          </Button>
        </div>
      )}
    </Panel>
  )
}
