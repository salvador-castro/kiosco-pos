'use client'

import { CONDICION_IVA_LABEL, CONDICIONES_IVA, formatCuit } from '@kiosco/shared'
import { FileText, Pencil, Trash2, Unlink } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { type Me } from '@/components/panel/encabezado'
import { Shell } from '@/components/panel/shell'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, esSinSesion } from '@/lib/cliente'
import { avisar, avisarError, avisarExito, confirmar } from '@/lib/toast'

interface Sede {
  id: string
  nombre: string
  codigo: string
  domicilio: string | null
  razonSocial: string | null
  cuit: string | null
  condicionIva: string | null
  ingresosBrutos: string | null
  inicioActividades: string | null
  puntoVenta: number | null
  cajas: {
    id: string
    nombre: string
    numero: number
    pcVinculada: boolean
    nombreEquipo: string | null
    ultimaSync: string | null
    versionApp: string | null
    estadoCola: {
      pendientes: number
      conError: number
      ultimoError: string | null
      erroresPull: number
      ultimoErrorPull: string | null
    } | null
  }[]
}

/** What the caja couldn't upload or apply, as it reported it in its last sync. */
function EstadoCola({ e }: { e: NonNullable<Sede['cajas'][number]['estadoCola']> }) {
  if (!e.pendientes && !e.erroresPull) return null
  return (
    <div className="ml-8 flex flex-col gap-0.5 text-xs">
      {e.pendientes > 0 && (
        <span className={e.conError ? 'text-destructive' : 'text-muted-foreground'}>
          {e.pendientes === 1 ? '1 cambio sin subir' : `${e.pendientes} cambios sin subir`}
          {e.conError > 0 && ` (${e.conError} rechazados por el servidor)`}
          {e.ultimoError && `: ${e.ultimoError}`}
        </span>
      )}
      {e.erroresPull > 0 && (
        <span className="text-destructive">
          {e.erroresPull === 1
            ? '1 dato del servidor no se pudo aplicar en la caja'
            : `${e.erroresPull} datos del servidor no se pudieron aplicar en la caja`}
          {e.ultimoErrorPull && `: ${e.ultimoErrorPull}`}
        </span>
      )}
    </div>
  )
}

/** "hace 2 min", "hace 3 h", or the date; never synced → "nunca sincronizó". */
function haceCuanto(iso: string | null): string {
  if (!iso) return 'nunca sincronizó'
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (min < 1) return 'sincronizó recién'
  if (min < 60) return `sincronizó hace ${min} min`
  if (min < 24 * 60) return `sincronizó hace ${Math.round(min / 60)} h`
  return `última sincronización: ${new Date(iso).toLocaleString('es-AR')}`
}

export default function SedesPage() {
  const router = useRouter()
  const [me, setMe] = useState<Me | null>(null)
  const [sedes, setSedes] = useState<Sede[] | null>(null)
  const [error, setError] = useState(false)
  const [editandoSede, setEditandoSede] = useState<string | null>(null)
  const [editandoFiscal, setEditandoFiscal] = useState<string | null>(null)
  const [editandoCaja, setEditandoCaja] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    try {
      const [m, s] = await Promise.all([api<Me>('/api/me'), api<{ sedes: Sede[] }>('/api/sedes')])
      setMe(m)
      setSedes(s.sedes)
    } catch (e) {
      if (esSinSesion(e)) router.replace('/login')
      else {
        setError(true)
        avisarError(e)
      }
    }
  }, [router])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void cargar()
  }, [cargar])

  if (error)
    return (
      <p className="p-6 text-muted-foreground">
        No se pudo cargar la página. Actualizá e intentá de nuevo.
      </p>
    )
  if (!me || !sedes) return <p className="p-6 text-muted-foreground">Cargando…</p>

  if (me.perfil.rol !== 'admin') {
    return (
      <Shell me={me} titulo="Sedes y cajas">
        <p className="text-sm text-muted-foreground">
          Las sedes y las cajas las administra solo el administrador.
        </p>
      </Shell>
    )
  }

  const gestiona = me.permisos.includes('sedes.gestionar')
  const configuraArca = me.permisos.includes('arca.configurar')

  async function eliminarCaja(s: Sede, c: Sede['cajas'][number]) {
    if (
      !(await confirmar(
        `¿Eliminar la caja #${c.numero} “${c.nombre}” de ${s.nombre}? Sus ventas y turnos quedan guardados.`,
        { confirmar: 'Eliminar' },
      ))
    ) {
      return
    }
    try {
      await api(`/api/sedes/${s.id}/cajas/${c.id}`, { method: 'DELETE' })
      setEditandoCaja(null)
      await cargar()
      avisarExito(`Caja #${c.numero} “${c.nombre}” eliminada.`)
    } catch (e) {
      avisarError(e)
    }
  }

  async function desvincularPc(s: Sede, c: Sede['cajas'][number]) {
    if (
      !(await confirmar(
        `¿Desvincular la PC${c.nombreEquipo ? ` “${c.nombreEquipo}”` : ''} de la caja #${c.numero} “${c.nombre}”? Esa PC va a dejar de funcionar hasta volver a vincularla; la caja queda libre para vincular otra.`,
        { confirmar: 'Desvincular' },
      ))
    ) {
      return
    }
    try {
      await api(`/api/sedes/${s.id}/cajas/${c.id}/dispositivo`, { method: 'DELETE' })
      await cargar()
      avisarExito(`PC desvinculada de la caja #${c.numero} “${c.nombre}”.`)
    } catch (e) {
      avisarError(e)
    }
  }

  return (
    <Shell me={me} titulo="Sedes y cajas">
      <section className="flex flex-col gap-4">
        {sedes.length === 0 && (
          <p className="text-sm text-muted-foreground">Todavía no hay sedes. Creá la primera.</p>
        )}
        {sedes.map((s) => (
          <Card key={s.id}>
            <CardHeader>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle>
                    {s.nombre} <Badge variant="secondary">{s.codigo}</Badge>
                  </CardTitle>
                  {s.domicilio && <CardDescription>{s.domicilio}</CardDescription>}
                </div>
                {gestiona && (
                  <div className="flex shrink-0 gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setEditandoSede((v) => (v === s.id ? null : s.id))}
                    >
                      <Pencil className="size-4" />
                      Editar
                    </Button>
                    {configuraArca && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditandoFiscal((v) => (v === s.id ? null : s.id))}
                      >
                        <FileText className="size-4" />
                        Datos fiscales
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {!s.cuit && configuraArca && (
                <CardDescription className="text-warning">
                  Sin datos fiscales cargados.
                </CardDescription>
              )}
              {editandoSede === s.id && (
                <EditarSede sede={s} alGuardar={cargar} onCerrar={() => setEditandoSede(null)} />
              )}
              {editandoFiscal === s.id && (
                <EditarDatosFiscales
                  sede={s}
                  esAdmin={!!me && me.permisos.includes('arca.configurar')}
                  alGuardar={cargar}
                  onCerrar={() => setEditandoFiscal(null)}
                />
              )}
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {s.cajas.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sin cajas.</p>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {s.cajas.map((c) => (
                    <li key={c.id} className="flex flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono">#{c.numero}</span> {c.nombre}
                        <Badge variant={c.pcVinculada ? 'default' : 'outline'}>
                          {c.pcVinculada ? 'PC vinculada' : 'Sin PC'}
                        </Badge>
                        {c.pcVinculada && c.nombreEquipo && (
                          <span className="font-mono text-xs text-muted-foreground">
                            {c.nombreEquipo}
                          </span>
                        )}
                        {c.pcVinculada && (
                          <span
                            className="text-xs text-muted-foreground"
                            title={
                              c.ultimaSync
                                ? new Date(c.ultimaSync).toLocaleString('es-AR')
                                : undefined
                            }
                          >
                            {haceCuanto(c.ultimaSync)}
                            {c.versionApp ? ` · v${c.versionApp}` : ''}
                          </span>
                        )}
                        {gestiona && (
                          <span className="ml-auto flex items-center gap-1">
                            {c.pcVinculada && (
                              <Button
                                size="sm"
                                variant="ghost"
                                title="Desvincular PC"
                                onClick={() => void desvincularPc(s, c)}
                              >
                                <Unlink className="size-4" />
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Editar caja"
                              onClick={() => setEditandoCaja((v) => (v === c.id ? null : c.id))}
                            >
                              <Pencil className="size-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-destructive"
                              title="Eliminar caja"
                              onClick={() => void eliminarCaja(s, c)}
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          </span>
                        )}
                      </div>
                      {editandoCaja === c.id && (
                        <EditarCaja
                          sede={s}
                          caja={c}
                          alGuardar={cargar}
                          onCerrar={() => setEditandoCaja(null)}
                        />
                      )}
                      {c.estadoCola && <EstadoCola e={c.estadoCola} />}
                    </li>
                  ))}
                </ul>
              )}
              {gestiona && <NuevaCaja sede={s} alCrear={cargar} />}
            </CardContent>
          </Card>
        ))}
        {gestiona && <NuevaSede alCrear={cargar} />}
      </section>
    </Shell>
  )
}

function useFormulario(alCrear: () => Promise<void>) {
  const [enviando, setEnviando] = useState(false)
  async function enviar(
    e: FormEvent<HTMLFormElement>,
    ruta: string,
    body: unknown,
    method = 'POST',
    exito?: string,
  ) {
    e.preventDefault()
    const form = e.currentTarget
    setEnviando(true)
    try {
      await api(ruta, { method, body })
      if (method === 'POST') form.reset()
      await alCrear()
      if (exito) avisarExito(exito)
    } catch (err) {
      avisarError(err)
    } finally {
      setEnviando(false)
    }
  }
  return { enviando, enviar }
}

function NuevaSede({ alCrear }: { alCrear: () => Promise<void> }) {
  const { enviando, enviar } = useFormulario(alCrear)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Nueva sede</CardTitle>
        <CardDescription>
          Los datos fiscales de la sede (si factura con otro CUIT) se cargan más adelante.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-3 sm:grid-cols-[2fr_1fr_3fr_auto] sm:items-end"
          onSubmit={(e) => {
            const f = new FormData(e.currentTarget)
            void enviar(
              e,
              '/api/sedes',
              {
                nombre: f.get('nombre'),
                codigo: f.get('codigo'),
                domicilio: f.get('domicilio'),
              },
              'POST',
              'Sede creada.',
            )
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="sede-nombre">Nombre</Label>
            <Input id="sede-nombre" name="nombre" required placeholder="Medrano" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="sede-codigo">Código</Label>
            <Input id="sede-codigo" name="codigo" required maxLength={4} placeholder="MED" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="sede-domicilio">Domicilio</Label>
            <Input id="sede-domicilio" name="domicilio" placeholder="Av. Medrano 951" />
          </div>
          <Button type="submit" disabled={enviando}>
            Crear
          </Button>{' '}
        </form>
      </CardContent>
    </Card>
  )
}

function NuevaCaja({ sede, alCrear }: { sede: Sede; alCrear: () => Promise<void> }) {
  const { enviando, enviar } = useFormulario(alCrear)
  const siguiente = Math.max(0, ...sede.cajas.map((c) => c.numero)) + 1
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        const f = new FormData(e.currentTarget)
        void enviar(
          e,
          `/api/sedes/${sede.id}/cajas`,
          {
            nombre: f.get('nombre'),
            numero: f.get('numero'),
          },
          'POST',
          'Caja creada.',
        )
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`caja-nombre-${sede.id}`} className="text-xs">
          Nueva caja
        </Label>
        <Input
          id={`caja-nombre-${sede.id}`}
          name="nombre"
          required
          defaultValue={`Caja ${siguiente}`}
          key={`n${siguiente}`}
          className="w-40"
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`caja-numero-${sede.id}`} className="text-xs">
          Número
        </Label>
        <Input
          id={`caja-numero-${sede.id}`}
          name="numero"
          type="number"
          min={1}
          max={99}
          required
          defaultValue={siguiente}
          key={`k${siguiente}`}
          className="w-20"
        />
      </div>
      <Button type="submit" size="sm" variant="secondary" disabled={enviando}>
        Agregar
      </Button>{' '}
    </form>
  )
}

function EditarSede({
  sede,
  alGuardar,
  onCerrar,
}: {
  sede: Sede
  alGuardar: () => Promise<void>
  onCerrar: () => void
}) {
  const { enviando, enviar } = useFormulario(async () => {
    await alGuardar()
    onCerrar()
  })
  return (
    <form
      className="mt-3 grid gap-3 rounded-lg border border-border bg-background p-3 sm:grid-cols-[2fr_1fr_3fr_auto] sm:items-end"
      onSubmit={(e) => {
        const f = new FormData(e.currentTarget)
        void enviar(
          e,
          `/api/sedes/${sede.id}`,
          { nombre: f.get('nombre'), codigo: f.get('codigo'), domicilio: f.get('domicilio') },
          'PATCH',
          'Sede actualizada.',
        )
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`es-nombre-${sede.id}`} className="text-xs">
          Nombre
        </Label>
        <Input id={`es-nombre-${sede.id}`} name="nombre" required defaultValue={sede.nombre} />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`es-codigo-${sede.id}`} className="text-xs">
          Código
        </Label>
        <Input
          id={`es-codigo-${sede.id}`}
          name="codigo"
          required
          maxLength={4}
          defaultValue={sede.codigo}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`es-dom-${sede.id}`} className="text-xs">
          Domicilio
        </Label>
        <Input id={`es-dom-${sede.id}`} name="domicilio" defaultValue={sede.domicilio ?? ''} />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={enviando}>
          Guardar
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCerrar}>
          Cancelar
        </Button>
      </div>{' '}
    </form>
  )
}

function EditarCaja({
  sede,
  caja,
  alGuardar,
  onCerrar,
}: {
  sede: Sede
  caja: Sede['cajas'][number]
  alGuardar: () => Promise<void>
  onCerrar: () => void
}) {
  const { enviando, enviar } = useFormulario(async () => {
    await alGuardar()
    onCerrar()
  })
  return (
    <form
      className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-background p-3"
      onSubmit={(e) => {
        const f = new FormData(e.currentTarget)
        void enviar(
          e,
          `/api/sedes/${sede.id}/cajas/${caja.id}`,
          { nombre: f.get('nombre'), numero: f.get('numero') },
          'PATCH',
          'Caja actualizada.',
        )
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`ec-nombre-${caja.id}`} className="text-xs">
          Nombre
        </Label>
        <Input
          id={`ec-nombre-${caja.id}`}
          name="nombre"
          required
          defaultValue={caja.nombre}
          className="w-40"
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`ec-numero-${caja.id}`} className="text-xs">
          Número
        </Label>
        <Input
          id={`ec-numero-${caja.id}`}
          name="numero"
          type="number"
          min={1}
          max={99}
          required
          defaultValue={caja.numero}
          className="w-20"
        />
      </div>
      <Button type="submit" size="sm" disabled={enviando}>
        Guardar
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCerrar}>
        Cancelar
      </Button>{' '}
    </form>
  )
}

interface DatosFiscalesArca {
  puntosVenta: number[]
  razonSocial: string | null
  condicionIva: string | null
  inicioActividades: string | null
  padron: 'ok' | 'no_autorizado' | 'error'
  aviso: string | null
}

function EditarDatosFiscales({
  sede,
  esAdmin,
  alGuardar,
  onCerrar,
}: {
  sede: Sede
  esAdmin: boolean
  alGuardar: () => Promise<void>
  onCerrar: () => void
}) {
  const { enviando, enviar } = useFormulario(async () => {
    await alGuardar()
    onCerrar()
  })
  const [razonSocial, setRazonSocial] = useState(sede.razonSocial ?? '')
  const [cuit, setCuit] = useState(sede.cuit ?? '')
  const [condicionIva, setCondicionIva] = useState(sede.condicionIva ?? '')
  const [ingresosBrutos, setIngresosBrutos] = useState(sede.ingresosBrutos ?? '')
  const [puntoVenta, setPuntoVenta] = useState(sede.puntoVenta ? String(sede.puntoVenta) : '')
  const [inicioActividades, setInicio] = useState(sede.inicioActividades ?? '')
  // CUIT options from the loaded ARCA certificates (admin only); each has its own environment.
  const [certs, setCerts] = useState<{ cuit: string; ambiente: 'homologacion' | 'produccion' }[]>(
    [],
  )
  const [trayendo, setTrayendo] = useState(false)
  const cuits = [...new Set(certs.map((c) => c.cuit))]
  // Authenticate in the chosen certificate's own environment, not the comercio's current one.
  const ambiente = certs.find((c) => c.cuit === cuit)?.ambiente
  useEffect(() => {
    let vivo = true
    api<{ certificados: { cuit: string; ambiente: 'homologacion' | 'produccion' }[] }>('/api/arca')
      .then((r) => {
        if (!vivo) return
        setCerts(r.certificados)
        if (!sede.cuit && r.certificados[0]) setCuit(r.certificados[0].cuit)
      })
      .catch(() => undefined)
    return () => {
      vivo = false
    }
  }, [sede.cuit])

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
          'Razón social, condición e inicio no se pudieron traer: el certificado no está habilitado para el padrón (constancia de inscripción) en ARCA.',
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

  return (
    <form
      className="mt-3 grid gap-3 rounded-lg border border-border bg-background p-3 sm:grid-cols-2"
      onSubmit={(e) =>
        void enviar(
          e,
          `/api/sedes/${sede.id}/fiscal`,
          {
            razonSocial,
            cuit,
            condicionIva,
            ingresosBrutos,
            inicioActividades: inicioActividades || null,
            puntoVenta,
          },
          'PATCH',
          'Datos fiscales guardados.',
        )
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
        <p className="text-xs text-muted-foreground">
          Datos del emisor para facturar en esta sede. Dejalos vacíos para usar los del comercio.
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
      <div className="flex flex-col gap-1">
        <Label htmlFor={`fi-rs-${sede.id}`} className="text-xs">
          Razón social
        </Label>
        <Input
          id={`fi-rs-${sede.id}`}
          value={razonSocial}
          onChange={(e) => setRazonSocial(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`fi-cuit-${sede.id}`} className="text-xs">
          CUIT{cuits.length > 0 ? ' (certificado)' : ''}
        </Label>
        {cuits.length > 0 ? (
          <select
            id={`fi-cuit-${sede.id}`}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            value={cuit}
            onChange={(e) => setCuit(e.target.value)}
          >
            {cuit && !cuits.includes(cuit) && <option value={cuit}>{formatCuit(cuit)}</option>}
            {cuits.map((c) => (
              <option key={c} value={c}>
                {formatCuit(c)}
              </option>
            ))}
          </select>
        ) : (
          <Input
            id={`fi-cuit-${sede.id}`}
            inputMode="numeric"
            value={cuit}
            onChange={(e) => setCuit(e.target.value)}
            placeholder="20123456783"
          />
        )}
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`fi-iva-${sede.id}`} className="text-xs">
          Condición frente al IVA
        </Label>
        <select
          id={`fi-iva-${sede.id}`}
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
        <Label htmlFor={`fi-ib-${sede.id}`} className="text-xs">
          Ingresos Brutos
        </Label>
        <Input
          id={`fi-ib-${sede.id}`}
          value={ingresosBrutos}
          onChange={(e) => setIngresosBrutos(e.target.value)}
          placeholder="Nº de IIBB (o CUIT si es local)"
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`fi-pv-${sede.id}`} className="text-xs">
          Punto de venta
        </Label>
        <Input
          id={`fi-pv-${sede.id}`}
          inputMode="numeric"
          value={puntoVenta}
          onChange={(e) => setPuntoVenta(e.target.value)}
          placeholder="1"
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`fi-ia-${sede.id}`} className="text-xs">
          Inicio de actividades
        </Label>
        <Input
          id={`fi-ia-${sede.id}`}
          type="date"
          value={inicioActividades}
          onChange={(e) => setInicio(e.target.value)}
        />
      </div>
      <div className="flex items-end gap-2">
        <Button type="submit" size="sm" disabled={enviando}>
          Guardar
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCerrar}>
          Cancelar
        </Button>
      </div>{' '}
    </form>
  )
}
