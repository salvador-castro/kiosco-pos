import { describe, expect, it } from 'vitest'
import { armarFactura, type ComprobanteTicket } from './factura'
import { aEscPos, aTexto, type VentaTicket } from './ticket'

const VENTA: VentaTicket = {
  comercio: { nombre: 'Bufet' },
  emisor: {
    razonSocial: 'Bufet Estudiantil SRL',
    cuit: '30712345671',
    condicionIva: 'responsable_inscripto',
    ingresosBrutos: '901-123456-7',
    domicilio: 'Av. Siempreviva 742, CABA',
    inicioActividades: '2016-03-01',
  },
  sede: { nombre: 'Campus', codigo: 'CAM', domicilio: 'Av. Siempreviva 742, CABA' },
  caja: { nombre: 'Caja 1', numero: 1 },
  venta: {
    numero: 45,
    fecha: '2027-01-05T13:00:00.000Z',
    subtotal: 231_50,
    descuento: 0,
    total: 231_50,
  },
  cajero: 'Ana',
  items: [
    {
      descripcion: 'Café',
      cantidad: 1000,
      unidadVenta: 'unidad',
      precioUnitario: 121_00,
      subtotal: 121_00,
    },
    {
      descripcion: 'Medialuna',
      cantidad: 1000,
      unidadVenta: 'unidad',
      precioUnitario: 110_50,
      subtotal: 110_50,
    },
  ],
  pagos: [{ medio: 'efectivo', monto: 231_50, vuelto: 68_50 }],
}

const FACTURA: ComprobanteTicket = {
  ambiente: 'produccion',
  cuit: '30712345671',
  tipo: 6,
  puntoVenta: 6,
  numero: 1234,
  fecha: '2027-01-05',
  total: 231_50,
  iva: 31_50,
  cae: '76012345678901',
  caeVencimiento: '2027-01-15',
}

const ver = (c: ComprobanteTicket, extra = {}) =>
  aTexto(armarFactura(VENTA, c, { ancho: 48, zonaHoraria: 'America/Buenos_Aires', ...extra }), 48)

describe('factura', () => {
  it('Factura B: tipo, número, CAE, IVA contenido y QR; sin "no válido como factura"', () => {
    const t = ver(FACTURA)
    expect(t).toContain('F A C T U R A   B')
    expect(t).toContain('Cód. 006')
    expect(t).toMatch(/Nº 00006-00001234 +05\/01\/2027/)
    expect(t).toContain('A consumidor final')
    expect(t).toContain('Ing. Brutos 901-123456-7')
    expect(t).toContain('IVA contenido: $31,50')
    expect(t).toContain('Otros impuestos nacionales indirectos: $0,00')
    expect(t).toContain('CAE 76012345678901')
    expect(t).toContain('Vto. CAE 15/01/2027')
    expect(t).toContain('[ Código QR de ARCA ]')
    expect(t).toContain('Su vuelto')
    expect(t).not.toMatch(/NO VÁLIDO|PRUEBA/)
  })

  it('emisor IVA Exento: muestra la condición y sigue siendo Factura B', () => {
    const exento = aTexto(
      armarFactura({ ...VENTA, emisor: { ...VENTA.emisor, condicionIva: 'exento' } }, FACTURA, {
        ancho: 48,
      }),
      48,
    )
    expect(exento).toContain('IVA Exento')
    expect(exento).toContain('F A C T U R A   B')
  })

  it('homologación y reimpresión se marcan; la C no lleva IVA contenido', () => {
    const t = ver({ ...FACTURA, tipo: 11, iva: 0, ambiente: 'homologacion' }, { reimpresion: true })
    expect(t).toContain('SIN VALIDEZ FISCAL')
    expect(t).toContain('REIMPRESIÓN')
    expect(t).toContain('F A C T U R A   C')
    expect(t).not.toContain('IVA contenido')
  })

  it('nota de crédito: indica la factura que anula y no repite los pagos', () => {
    const t = ver({
      ...FACTURA,
      tipo: 8,
      numero: 7,
      asociado: { tipo: 6, puntoVenta: 6, numero: 1234 },
    })
    expect(t).toContain('Anula: Factura B 00006-00001234')
    expect(t).not.toContain('Su vuelto')
  })

  it('el QR va como GS ( k con la URL de ARCA', () => {
    const bytes = aEscPos(armarFactura(VENTA, FACTURA, { ancho: 48 }), {
      ancho: 48,
      pagina: 'pc850',
    })
    const s = String.fromCharCode(...bytes)
    expect(s).toContain('\x1d(k\x04\x001A2\x00')
    const i = s.indexOf('https://www.afip.gob.ar/fe/qr/?p=')
    expect(i).toBeGreaterThan(0)
    const p = s.slice(i + 33, s.indexOf('\x1d', i))
    expect(JSON.parse(atob(p))).toMatchObject({
      ptoVta: 6,
      tipoCmp: 6,
      nroCmp: 1234,
      importe: 231.5,
      codAut: 76012345678901,
    })
  })
})
