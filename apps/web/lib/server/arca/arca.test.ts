import forge from 'node-forge'
import { describe, expect, it } from 'vitest'
import { ArcaError, cuerpoSoap, parsearXml } from './soap'
import { crearTra, fechaArca, firmarTra, parsearLoginCms } from './wsaa'
import {
  TIPO_COMPROBANTE,
  centavosDeArca,
  detalleCae,
  parsearConsulta,
  parsearPuntosVenta,
  parsearCae,
  parsearUltimoComprobante,
  type SolicitudCae,
} from './wsfe'

const sobre = (cuerpo: string) =>
  `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>${cuerpo}</soap:Body></soap:Envelope>`

function certificadoDePrueba() {
  const claves = forge.pki.rsa.generateKeyPair(1024)
  const cert = forge.pki.createCertificate()
  cert.publicKey = claves.publicKey
  cert.serialNumber = '01'
  cert.validity.notBefore = new Date()
  cert.validity.notAfter = new Date(Date.now() + 86_400_000)
  const nombre = [{ name: 'commonName', value: 'prueba' }]
  cert.setSubject(nombre)
  cert.setIssuer(nombre)
  cert.sign(claves.privateKey, forge.md.sha256.create())
  return {
    certPem: forge.pki.certificateToPem(cert),
    keyPem: forge.pki.privateKeyToPem(claves.privateKey),
  }
}

describe('WSAA', () => {
  it('fecha en hora argentina con offset fijo', () => {
    expect(fechaArca(new Date('2026-12-19T15:30:00.000Z'))).toBe('2026-12-19T12:30:00-03:00')
  })

  it('TRA con ventana de ±10 minutos y el servicio', () => {
    const tra = parsearXml(crearTra('wsfe', new Date('2026-12-19T15:30:00.000Z')))
    expect(tra.loginTicketRequest).toEqual({
      header: {
        uniqueId: String(Date.parse('2026-12-19T15:30:00.000Z') / 1000),
        generationTime: '2026-12-19T12:20:00-03:00',
        expirationTime: '2026-12-19T12:40:00-03:00',
      },
      service: 'wsfe',
    })
  })

  it('firma un CMS que incluye el TRA y el certificado', () => {
    const { certPem, keyPem } = certificadoDePrueba()
    const tra = crearTra('wsfe')
    const cms = firmarTra(tra, certPem, keyPem)
    const der = forge.util.decode64(cms)
    const p7 = forge.pkcs7.messageFromAsn1(forge.asn1.fromDer(der)) as forge.pkcs7.PkcsSignedData
    // Attached signature: the TRA travels inside the CMS (checked with `openssl cms -verify`).
    expect(der).toContain(tra)
    expect(p7.certificates).toHaveLength(1)
  })

  it('lee token, sign y vencimiento del loginCmsReturn escapado', () => {
    const ticket =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><loginTicketResponse version="1.0"><header><source>CN=wsaa</source><destination>SERIALNUMBER=CUIT 20123456786</destination><uniqueId>1</uniqueId><generationTime>2026-12-19T12:20:00.000-03:00</generationTime><expirationTime>2026-12-20T00:40:00.000-03:00</expirationTime></header><credentials><token>PD94bWwg</token><sign>c2lnbg==</sign></credentials></loginTicketResponse>'
    const escapado = ticket.replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    const cuerpo = cuerpoSoap(
      sobre(
        `<loginCmsResponse xmlns="http://wsaa.view.sua.dvadac.desein.afip.gov"><loginCmsReturn>${escapado}</loginCmsReturn></loginCmsResponse>`,
      ),
    )
    expect(parsearLoginCms(cuerpo)).toEqual({
      token: 'PD94bWwg',
      sign: 'c2lnbg==',
      expiracion: '2026-12-20T00:40:00.000-03:00',
    })
  })

  it('un fault de SOAP es un ArcaError con su código', () => {
    const fault = sobre(
      '<soap:Fault><faultcode xmlns:ns1="http://xml.apache.org/axis/">ns1:coe.alreadyAuthenticated</faultcode><faultstring>El CEE ya posee un TA valido para el acceso al WSN solicitado</faultstring></soap:Fault>',
    )
    expect(() => cuerpoSoap(fault)).toThrowError(ArcaError)
    try {
      cuerpoSoap(fault)
    } catch (e) {
      expect((e as ArcaError).codigo).toBe('coe.alreadyAuthenticated')
    }
  })
})

describe('WSFE', () => {
  const base: SolicitudCae = {
    puntoVenta: 3,
    tipo: TIPO_COMPROBANTE.facturaB,
    numero: 125,
    fecha: '20261219',
    total: 121_00,
    iva: 21_00,
  }

  /** The FECAEDetRequest node of a request built by detalleCae. */
  const detalle = (s: SolicitudCae) => {
    const r = parsearXml(`<r>${detalleCae(s)}</r>`).r as {
      FeCAEReq: { FeDetReq: { FECAEDetRequest: Record<string, unknown> } }
    }
    return r.FeCAEReq.FeDetReq.FECAEDetRequest
  }

  it('Factura B: neto + IVA 21% y consumidor final', () => {
    const d = detalle(base)
    expect(d).toMatchObject({
      DocTipo: '99',
      DocNro: '0',
      CbteDesde: '125',
      ImpTotal: '121.00',
      ImpNeto: '100.00',
      ImpIVA: '21.00',
      CondicionIVAReceptorId: '5',
      Iva: { AlicIva: { Id: '5', BaseImp: '100.00', Importe: '21.00' } },
    })
  })

  it('Factura B con varias alícuotas: un AlicIva por alícuota', () => {
    const d = detalle({
      ...base,
      total: 231_50,
      iva: 31_50,
      alicuotas: [
        { idArca: 4, base: 100_00, iva: 10_50 },
        { idArca: 5, base: 100_00, iva: 21_00 },
      ],
    })
    expect(d).toMatchObject({ ImpTotal: '231.50', ImpNeto: '200.00', ImpIVA: '31.50' })
    expect(d.Iva).toEqual({
      AlicIva: [
        { Id: '4', BaseImp: '100.00', Importe: '10.50' },
        { Id: '5', BaseImp: '100.00', Importe: '21.00' },
      ],
    })
    expect(() => detalleCae({ ...base, alicuotas: [{ idArca: 5, base: 1, iva: 1 }] })).toThrow()
  })

  it('Factura C: sin IVA discriminado', () => {
    const d = detalle({ ...base, tipo: TIPO_COMPROBANTE.facturaC, iva: 0 })
    expect(d).toMatchObject({ ImpNeto: '121.00', ImpIVA: '0.00' })
    expect(d.Iva).toBeUndefined()
  })

  it('Nota de crédito C con el comprobante asociado', () => {
    const d = detalle({
      ...base,
      tipo: TIPO_COMPROBANTE.notaCreditoC,
      iva: 0,
      asociado: {
        tipo: TIPO_COMPROBANTE.facturaC,
        puntoVenta: 3,
        numero: 7,
        fecha: '20261218',
        cuit: '20123456786',
      },
    })
    expect(d).toMatchObject({
      ImpIVA: '0.00',
      CbtesAsoc: {
        CbteAsoc: { Tipo: '11', PtoVta: '3', Nro: '7', Cuit: '20123456786', CbteFch: '20261218' },
      },
    })
    expect(d.Iva).toBeUndefined()
  })

  it('consulta de un comprobante emitido, importes a centavos', () => {
    expect(centavosDeArca('121.5')).toBe(121_50)
    expect(centavosDeArca('0.07')).toBe(7)
    expect(centavosDeArca('10')).toBe(10_00)
    expect(
      parsearConsulta({
        ResultGet: { CbteFch: '20261219', ImpTotal: '10', ImpIVA: '0', CodAutorizacion: '7651' },
      }),
    ).toMatchObject({ fecha: '20261219', total: 10_00, iva: 0, cae: '7651' })
  })

  it('puntos de venta para web services', () => {
    expect(parsearPuntosVenta({ Errors: { Err: { Code: '602', Msg: 'Sin Resultados' } } })).toEqual(
      [],
    )
    expect(
      parsearPuntosVenta({
        ResultGet: {
          PtoVenta: [
            { Nro: '2', EmisionTipo: 'CAE - RECE', Bloqueado: 'N', FchBaja: 'NULL' },
            { Nro: '4', EmisionTipo: 'CAE - RECE', Bloqueado: 'S', FchBaja: '20250101' },
          ],
        },
      }),
    ).toEqual([
      { numero: 2, emisionTipo: 'CAE - RECE', bloqueado: false, baja: null },
      { numero: 4, emisionTipo: 'CAE - RECE', bloqueado: true, baja: '20250101' },
    ])
  })

  it('último comprobante y errores de ARCA', () => {
    expect(parsearUltimoComprobante({ PtoVta: '3', CbteTipo: '6', CbteNro: '124' })).toBe(124)
    expect(() =>
      parsearUltimoComprobante({
        Errors: {
          Err: { Code: '600', Msg: 'ValidacionDeToken: No validaron las fechas del token' },
        },
      }),
    ).toThrowError('600: ValidacionDeToken')
  })

  it('CAE aprobado y rechazado con observaciones', () => {
    expect(
      parsearCae({
        FeCabResp: { Resultado: 'A' },
        FeDetResp: {
          FECAEDetResponse: { Resultado: 'A', CAE: '76512345678901', CAEFchVto: '20261229' },
        },
      }),
    ).toEqual({ aprobado: true, cae: '76512345678901', vencimiento: '20261229', observaciones: [] })
    expect(
      parsearCae({
        FeCabResp: { Resultado: 'R' },
        FeDetResp: {
          FECAEDetResponse: {
            Resultado: 'R',
            CAE: '',
            Observaciones: {
              Obs: [
                { Code: '10016', Msg: 'El numero o fecha del comprobante no se corresponde' },
                { Code: '10242', Msg: 'Falta CondicionIVAReceptorId' },
              ],
            },
          },
        },
      }),
    ).toEqual({
      aprobado: false,
      observaciones: [
        '10016: El numero o fecha del comprobante no se corresponde',
        '10242: Falta CondicionIVAReceptorId',
      ],
    })
  })
})
