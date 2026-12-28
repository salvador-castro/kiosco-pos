import { describe, expect, it } from 'vitest'
import { armarComanda } from './comanda'
import { aTexto, type VentaTicket } from './ticket'

const VENTA: VentaTicket = {
  comercio: { nombre: 'Buffet Albert Einstein' },
  emisor: {
    razonSocial: 'Buffet Albert Einstein',
    cuit: '33714415749',
    condicionIva: 'responsable_inscripto',
    ingresosBrutos: null,
    domicilio: 'Campus',
    inicioActividades: '2020-03-01',
  },
  sede: { nombre: 'Campus', codigo: 'CAM', domicilio: 'Campus' },
  caja: { nombre: 'Caja 1', numero: 1 },
  venta: {
    numero: 1234,
    fecha: '2026-12-25T15:30:00.000Z',
    subtotal: 310_000,
    descuento: 0,
    total: 310_000,
  },
  cajero: 'Ana',
  items: [
    {
      descripcion: 'Café chico',
      cantidad: 1000,
      unidadVenta: 'unidad',
      precioUnitario: 150_000,
      subtotal: 150_000,
    },
    {
      descripcion: 'Medialuna',
      cantidad: 2000,
      unidadVenta: 'unidad',
      precioUnitario: 80_000,
      subtotal: 160_000,
    },
  ],
  pagos: [{ medio: 'efectivo', monto: 500_000, vuelto: 190_000 }],
}

const opc = { ancho: 48, pie: '¡Gracias!', zonaHoraria: 'America/Argentina/Buenos_Aires' }

describe('comanda', () => {
  it('es un pedido no fiscal: título COMANDA, ítems y total, sin leyendas de factura', () => {
    const texto = aTexto(armarComanda(VENTA, opc), opc.ancho)
    expect(texto).toContain('C O M A N D A')
    expect(texto).toContain('Pedido CAM-C01-001234')
    expect(texto).toContain('Café chico')
    expect(texto).toContain('Medialuna')
    expect(texto).toContain('Su vuelto')
    // A comanda is not a fiscal document.
    expect(texto).not.toContain('NO VÁLIDO COMO FACTURA')
    expect(texto).not.toContain('FACTURA')
    expect(texto).not.toContain('CAE')
  })

  it('marca la reimpresión', () => {
    const texto = aTexto(armarComanda(VENTA, { ...opc, reimpresion: true }), opc.ancho)
    expect(texto).toContain('REIMPRESIÓN')
  })
})
