'use client'

import { useCallback, useEffect, useState } from 'react'
import { useMe } from '@/components/panel/encabezado'
import { Shell } from '@/components/panel/shell'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/cliente'
import { avisarError, avisarExito } from '@/lib/toast'

export default function CuentaPage() {
  const { me, error } = useMe()
  const [restantes, setRestantes] = useState<number | null>(null)
  const [codigos, setCodigos] = useState<string[] | null>(null)
  const [confirmando, setConfirmando] = useState(false)
  const [generando, setGenerando] = useState(false)

  const cargar = useCallback(async () => {
    try {
      const r = await api<{ restantes: number }>('/api/auth/mfa/codigos')
      setRestantes(r.restantes)
    } catch (e) {
      avisarError(e)
    }
  }, [])
  useEffect(() => {
    void api<{ restantes: number }>('/api/auth/mfa/codigos').then(
      (r) => setRestantes(r.restantes),
      (e) => avisarError(e),
    )
  }, [])

  const regenerar = async () => {
    setGenerando(true)
    try {
      const r = await api<{ codigos: string[] }>('/api/auth/mfa/codigos', { body: {} })
      setCodigos(r.codigos)
      setConfirmando(false)
      await cargar()
      avisarExito('Se generaron 10 códigos nuevos. Los anteriores ya no sirven.')
    } catch (e) {
      avisarError(e)
    } finally {
      setGenerando(false)
    }
  }

  if (error)
    return (
      <p className="p-6 text-muted-foreground">
        No se pudo cargar la página. Actualizá e intentá de nuevo.
      </p>
    )
  if (!me) return <p className="p-6 text-muted-foreground">Cargando…</p>

  return (
    <Shell me={me} titulo="Mi cuenta">
      <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-6">
        <div className="flex flex-col gap-1">
          <h2 className="text-title font-semibold">Códigos de recuperación (2FA)</h2>
          <p className="text-muted-foreground">
            Sirven para entrar al panel si perdés el teléfono con la app de autenticación. Cada
            código se usa una sola vez. Cuando se te estén por acabar, generá nuevos; al hacerlo, los
            anteriores dejan de funcionar.
          </p>
        </div>
        {codigos ? (
          <>
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-muted/40 p-4 sm:max-w-sm">
              {codigos.map((c) => (
                <code key={c} className="font-mono tracking-wider select-all">
                  {c}
                </code>
              ))}
            </div>
            <p className="text-note text-muted-foreground">
              Guardalos ahora: no se vuelven a mostrar. Los códigos anteriores ya no sirven.
            </p>
          </>
        ) : (
          <p className="text-muted-foreground">
            {restantes === null
              ? 'Cargando…'
              : `Te quedan ${restantes} código${restantes === 1 ? '' : 's'} sin usar.`}
          </p>
        )}
        {confirmando ? (
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-4 sm:max-w-sm">
            <p>Se generan 10 códigos nuevos y los actuales dejan de funcionar. ¿Seguro?</p>
            <div className="flex gap-2">
              <Button onClick={() => void regenerar()} disabled={generando}>
                {generando ? 'Generando…' : 'Sí, generar nuevos'}
              </Button>
              <Button variant="ghost" onClick={() => setConfirmando(false)} disabled={generando}>
                Cancelar
              </Button>
            </div>
          </div>
        ) : (
          <div>
            <Button
              variant="outline"
              onClick={() => {
                setConfirmando(true)
                setCodigos(null)
              }}
            >
              Generar códigos nuevos
            </Button>
          </div>
        )}
      </section>
    </Shell>
  )
}
