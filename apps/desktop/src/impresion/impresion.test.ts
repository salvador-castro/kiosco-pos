import { describe, expect, it } from 'vitest'
import { aAscii, codificar, largo } from './codificacion'
import {
  aEscPos,
  armarTicket,
  aTexto,
  bytesAbrirCajon,
  columnas,
  envolver,
  paginaDePrueba,
  type Linea,
  type VentaTicket,
} from './ticket'

const VENTA: VentaTicket = {
  comercio: { nombre: 'Kiosco Ñandú' },
  emisor: {
    razonSocial: 'Ñandú SRL',
    cuit: '20111111112',
    condicionIva: 'monotributo',
    ingresosBrutos: null,
    domicilio: 'Av. Siempreviva 742, CABA',
    inicioActividades: '2024-03-01',
  },
  sede: { nombre: 'Campus', codigo: 'CAM', domicilio: 'Av. Siempreviva 742, CABA' },
  caja: { nombre: 'Caja 3', numero: 3 },
  venta: {
    numero: 123,
    fecha: '2026-11-17T19:30:00.000Z',
    subtotal: 1_852_642,
    descuento: 185_264,
    total: 1_667_378,
  },
  cajero: 'Ana',
  items: [
    {
      descripcion: 'Alfajor triple chocolate con dulce de leche y baño de chocolate semiamargo',
      cantidad: 3000,
      unidadVenta: 'unidad',
      precioUnitario: 80_000,
      subtotal: 240_000,
    },
    {
      descripcion: 'Queso cremoso',
      cantidad: 250,
      unidadVenta: 'kg',
      precioUnitario: 1_234_567,
      subtotal: 308_642,
    },
    {
      descripcion: 'Vino',
      cantidad: 1000,
      unidadVenta: 'unidad',
      precioUnitario: 1_304_000,
      subtotal: 1_304_000,
    },
  ],
  pagos: [
    { medio: 'debito', monto: 1_000_000, vuelto: 0 },
    { medio: 'efectivo', monto: 667_378, vuelto: 332_622 },
  ],
}

const opciones = { zonaHoraria: 'America/Argentina/Buenos_Aires', pie: '¡Gracias por su compra!' }

/** Visible width of each line on paper (double size counts twice). */
const anchos = (lineas: Linea[], ancho: number) =>
  lineas.map((l) =>
    l.tipo === 'texto' ? largo(l.texto) * (l.grande ? 2 : 1) : l.tipo === 'separador' ? ancho : 0,
  )

describe('codificación', () => {
  it('PC850 para el español', () => {
    expect(codificar('ñÑáéíóú¿¡°', 'pc850')).toEqual([
      0xa4,
      0xa5,
      0xa0,
      0x82,
      0xa1,
      0xa3 - 1,
      0xa3,
      0xa8,
      0xad,
      0xf8,
    ])
  })

  it('sin acentos translitera y reemplaza lo que no existe', () => {
    expect(aAscii('Ñandú – ¿café? “ok” €')).toBe('Nandu - cafe? "ok" EUR')
    expect(String.fromCharCode(...codificar('Ñandú', 'sin_acentos'))).toBe('Nandu')
    // NBSP from Intl → plain space; unknown → "?"
    expect(codificar('$ 1', 'pc850')).toEqual([0x24, 0x20, 0x31])
    expect(aAscii('日')).toBe('?')
  })
})

describe('armado', () => {
  it('envolver y columnas', () => {
    expect(envolver('uno dos tres cuatro', 9)).toEqual(['uno dos', 'tres', 'cuatro'])
    expect(envolver('supercalifragilístico', 8)).toEqual(['supercal', 'ifragilí', 'stico'])
    expect(columnas('Total', '$10', 12)).toEqual(['Total    $10'])
    expect(columnas('Un nombre largo', '$1.000', 12)).toEqual([
      'Un nombre',
      'largo',
      '      $1.000',
    ])
  })

  it.each([48, 32])('ninguna línea supera %i columnas', (ancho) => {
    const lineas = armarTicket(VENTA, { ...opciones, ancho })
    expect(Math.max(...anchos(lineas, ancho))).toBeLessThanOrEqual(ancho)
    expect(
      Math.max(...anchos(paginaDePrueba(ancho, 'EPSON TM-T20 Receipt'), ancho)),
    ).toBeLessThanOrEqual(ancho)
  })

  it('encabezado: razón social del emisor en grande, sin repetirla; IVA de la sede', () => {
    const lineas = armarTicket(VENTA, { ...opciones, ancho: 48 })
    expect(lineas[0]).toMatchObject({ texto: 'Ñandú SRL', grande: true })
    const textos = lineas.flatMap((l) => (l.tipo === 'texto' ? [l.texto] : []))
    expect(textos.filter((x) => x.includes('Ñandú SRL'))).toHaveLength(1)
    expect(textos.some((x) => x.includes('Kiosco Ñandú'))).toBe(false)
    const t = aTexto(lineas, 48)
    expect(t).toContain('CUIT 20-11111111-2 · Monotributo')
    const ri = aTexto(
      armarTicket(
        { ...VENTA, emisor: { ...VENTA.emisor, condicionIva: 'responsable_inscripto' } },
        { ...opciones, ancho: 48 },
      ),
      48,
    )
    expect(ri).toContain('CUIT 20-11111111-2 · Responsable inscripto')
    const sinRazon = armarTicket(
      { ...VENTA, emisor: { ...VENTA.emisor, razonSocial: null } },
      { ...opciones, ancho: 48 },
    )
    expect(sinRazon[0]).toMatchObject({ texto: 'Kiosco Ñandú', grande: true })
  })

  it('contenido: leyenda, número, cantidades, descuento, vuelto, pie', () => {
    const t = aTexto(armarTicket(VENTA, { ...opciones, ancho: 48 }), 48)
    expect(t).toContain('NO VÁLIDO COMO FACTURA')
    expect(t).toContain('CUIT 20-11111111-2')
    expect(t).toMatch(/Ticket CAM-C03-000123\s+17\/11\/2026 16:30/)
    expect(t).toContain('Sede Campus')
    expect(t).toContain('Av. Siempreviva 742, CABA')
    expect(t).toContain('Caja 3 · Atendió: Ana')
    expect(t).toMatch(/ {2}3 x \$800,00\s+\$2\.400,00/)
    expect(t).toMatch(/ {2}0,250 kg x \$12\.345,67\/kg\s+\$3\.086,42/)
    expect(t).toMatch(/Descuento\s+-\$1\.852,64/)
    expect(t).toMatch(/Efectivo\s+\$10\.000,00/) // handed over = applied + change
    expect(t).toMatch(/Su vuelto\s+\$3\.326,22/)
    expect(t).toContain('¡Gracias por su compra!')
    expect(t).not.toContain('REIMPRESIÓN')
    expect(aTexto(armarTicket(VENTA, { ...opciones, ancho: 48, reimpresion: true }), 48)).toContain(
      '*** REIMPRESIÓN ***',
    )
  })
})

describe('bytes ESC/POS', () => {
  const lineas = armarTicket(VENTA, { ...opciones, ancho: 48 })
  const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')

  it('inicializa, elige la página de códigos y corta al final', () => {
    const b = aEscPos(lineas, { ancho: 48, pagina: 'pc850' })
    expect(hex(b.slice(0, 5))).toBe('1b401b7402') // ESC @, ESC t 2
    expect(hex(b.slice(-4))).toBe('1d564203') // GS V 66 3
    expect([...b]).toContain(0xa4) // ñ in PC850
    expect(hex(b)).not.toContain('1b7000') // no drawer kick
  })

  it('abre el cajón solo si se pide, antes del texto', () => {
    const b = aEscPos(lineas, { ancho: 48, pagina: 'pc850', abrirCajon: true })
    expect(hex(b.slice(5, 10))).toBe('1b700019fa')
    expect(hex(bytesAbrirCajon('pc850'))).toBe('1b401b74021b700019fa')
  })

  it('sin acentos: solo ASCII imprimible y comandos', () => {
    const b = aEscPos(lineas, { ancho: 48, pagina: 'sin_acentos' })
    expect([...b].some((x) => x >= 0x80)).toBe(false)
    expect(hex(b.slice(0, 5))).toBe('1b401b7400')
  })
})
