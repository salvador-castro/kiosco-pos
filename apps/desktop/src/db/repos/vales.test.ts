import {
  agregarItem,
  CARRITO_VACIO,
  CONFIG_BALANZA_DEFAULT,
  newId,
  type ProductoInput,
} from '@kiosco/shared'
import { describe, expect, it } from 'vitest'
import { armarZTurno } from '@/impresion/z'
import { aTexto } from '@/impresion/ticket'
import { armarVale } from '@/impresion/vale'
import { crearProducto } from './productos'
import { setupConAdmin } from './testing'
import { abrirTurno, cabeceraImpresion, efectivoEnCaja, resumenTurno } from './turnos'
import { cobrarVale, listarVales, totalPendienteVales } from './vales'
import { buscarParaVenta, registrarVenta, ventaParaTicket } from './ventas'

const ALFAJOR: ProductoInput = {
  nombre: 'Alfajor',
  categoriaId: null,
  proveedorId: null,
  unidadVenta: 'unidad',
  costo: 50_000,
  margenBps: null,
  precioVenta: 100_000,
  alicuotaIvaBps: 2100,
  stockMinimo: 0,
  controlaStock: true,
  activo: true,
  codigos: ['7790895000997'],
  stockInicial: 10_000,
}

/** Caja with an open shift ($0) and a $3.000 sale: $1.000 cash, $2.000 left on a vale. */
async function conVale() {
  const s = await setupConAdmin()
  await crearProducto(s.db, s.actor, ALFAJOR)
  const turno = await abrirTurno(s.db, s.actor, { montoInicial: 0 })
  const r = await buscarParaVenta(s.db, s.actor.sedeId, '7790895000997', CONFIG_BALANZA_DEFAULT)
  if (r.tipo !== 'producto') throw new Error(r.tipo)
  const venta = await registrarVenta(s.db, s.actor, {
    carrito: agregarItem(CARRITO_VACIO, r.producto, 3000, newId).carrito,
    pagos: [
      { medio: 'efectivo', monto: 100_000 },
      { medio: 'vale', monto: 200_000 },
    ],
    politicaStock: 'avisar',
  })
  return { ...s, turno, venta }
}

describe('vales', () => {
  it('una venta con vale deja el vale pendiente, numerado como el ticket, y va a sincronizar', async () => {
    const { db, sqlite, venta } = await conVale()
    expect(venta.valeId).not.toBeNull()
    const [v] = await listarVales(db, { estado: 'pendientes' })
    expect(v).toMatchObject({ monto: 200_000, cobrado: 0, pendiente: 200_000 })
    expect(v?.numero).toMatch(/-C\d{2}-000001$/)
    expect(await totalPendienteVales(db)).toBe(200_000)
    const tablas = sqlite.prepare('select tabla from outbox order by rowid').all() as {
      tabla: string
    }[]
    // After the sale (the server needs it first).
    expect(tablas.map((t) => t.tabla).indexOf('vales')).toBeGreaterThan(
      tablas.map((t) => t.tabla).indexOf('ventas'),
    )
  })

  it('se imprime para firmar con lo que pagó y lo que debe', async () => {
    const { db, venta } = await conVale()
    const lineas = armarVale(await ventaParaTicket(db, venta.id), { ancho: 48 })
    const grandes = lineas.flatMap((l) => (l.tipo === 'texto' && l.grande ? [l.texto] : []))
    expect(grandes).toContain('VALE')
    expect(grandes.some((t) => /^DEBE\s+\$2\.000,00$/.test(t))).toBe(true)
    const texto = aTexto(lineas, 48)
    expect(texto).toMatch(/Pagó \(Efectivo\)\s+\$1\.000,00/)
    expect(texto).toContain('Firma: ')
    expect(texto).toContain('Aclaración: ')
  })

  it('pago parcial y total: el efectivo entra al turno y el vale pasa a pagados', async () => {
    const { db, actor, turno } = await conVale()
    const [v] = await listarVales(db, { estado: 'pendientes' })
    if (!v) throw new Error('sin vale')
    const r1 = await cobrarVale(db, actor, { valeId: v.id, monto: 50_000, medio: 'efectivo' })
    expect(r1.pendiente).toBe(150_000)
    await expect(
      cobrarVale(db, actor, { valeId: v.id, monto: 150_001, medio: 'transferencia' }),
    ).rejects.toThrow(/supera/)
    await cobrarVale(db, actor, { valeId: v.id, monto: 150_000, medio: 'transferencia' })

    expect(await listarVales(db, { estado: 'pendientes' })).toEqual([])
    expect(await listarVales(db, { estado: 'pagados' })).toHaveLength(1)
    await expect(
      cobrarVale(db, actor, { valeId: v.id, monto: 1, medio: 'efectivo' }),
    ).rejects.toThrow(/pagado/)

    // Cash: $1.000 of the sale + $500 of the vale. The vale itself isn't money.
    expect(await efectivoEnCaja(db, turno.id)).toBe(150_000)
    const resumen = await resumenTurno(db, turno.id)
    expect(resumen.cobrosVale).toEqual({ efectivo: 50_000, transferencia: 150_000 })
    expect(resumen.calculado).toMatchObject({ efectivo: 150_000, transferencia: 150_000 })

    const z = aTexto(
      armarZTurno(resumen, await cabeceraImpresion(db, actor.cajaId), {
        ancho: 48,
        impreso: new Date(),
      }),
      48,
    )
    expect(z).toMatch(/Quedaron en vale\s+\$2\.000,00/)
    expect(z).toMatch(/Pagos de vales\s+\$2\.000,00/)
    expect(z).toMatch(/\+ Pagos de vales en efectivo\s+\$500,00/)
  })

  it('sin turno propio abierto no se cobra', async () => {
    const { db, actor, sqlite } = await conVale()
    const [v] = await listarVales(db, { estado: 'pendientes' })
    sqlite.prepare("update turnos set estado = 'cerrado'").run()
    await expect(
      cobrarVale(db, actor, { valeId: v?.id ?? '', monto: 1000, medio: 'efectivo' }),
    ).rejects.toThrow()
  })
})
