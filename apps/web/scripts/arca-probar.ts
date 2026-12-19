/**
 * Checks an ARCA certificate end to end: WSAA login, WSFE health and last invoice numbers.
 * Optionally issues a small test invoice, or the credit note that cancels one:
 *
 *   ARCA_CERT_PATH=… ARCA_KEY_PATH=… ARCA_CUIT=… ARCA_PUNTO_VENTA=… \
 *   ARCA_AMBIENTE=homologacion|produccion pnpm arca:probar \
 *     [--emitir [--monto <pesos>] | --anular <n.º de factura>] [--tipo B|C] [--confirmar-produccion]
 *
 * In producción the documents are real: it takes --confirmar-produccion and at most $1.000.
 *
 * The certificate and key are read from disk and never printed. The TA (token + sign) is
 * cached in ~/.cache/kiosco-pos (mode 0600) because ARCA refuses a new one for ~12 h.
 */
import { validarCuit } from '@kiosco/shared'
import forge from 'node-forge'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { ArcaError, type AmbienteArca } from '../lib/server/arca/soap'
import { loginCms, type TicketAcceso } from '../lib/server/arca/wsaa'
import {
  TIPO_COMPROBANTE,
  consultarComprobante,
  feDummy,
  puntosVentaWs,
  solicitarCae,
  ultimoComprobante,
  type TipoComprobante,
} from '../lib/server/arca/wsfe'

const ok = (m: string) => console.log(`  ✔ ${m}`)
const paso = (m: string) => console.log(`\n${m}`)

function salir(mensaje: string): never {
  console.error(`\n✘ ${mensaje}`)
  process.exit(1)
}

function requerida(nombre: string): string {
  const v = process.env[nombre]?.trim()
  if (!v || v.startsWith('<')) salir(`Falta ${nombre}`)
  return v
}

/** pnpm --filter runs inside apps/web: resolve relative paths from where it was called. */
function ruta(nombre: string): string {
  const p = requerida(nombre).replace(/^~(?=\/|$)/, homedir())
  const absoluta = resolve(process.env.INIT_CWD ?? process.cwd(), p)
  if (!existsSync(absoluta)) salir(`${nombre}: no existe ${absoluta}`)
  return absoluta
}

function argumento(nombre: string): string | undefined {
  const i = process.argv.indexOf(nombre)
  return i === -1 ? undefined : process.argv[i + 1]
}

function archivoTa(cuit: string, ambiente: AmbienteArca): string {
  return join(homedir(), '.cache', 'kiosco-pos', `arca-ta-${cuit}-${ambiente}.json`)
}

function taGuardado(archivo: string): TicketAcceso | null {
  if (!existsSync(archivo)) return null
  try {
    const ta = JSON.parse(readFileSync(archivo, 'utf8')) as TicketAcceso
    // Leave a 5-minute margin before expiry.
    return Date.parse(ta.expiracion) - Date.now() > 5 * 60_000 ? ta : null
  } catch {
    return null
  }
}

function guardarTa(archivo: string, ta: TicketAcceso): void {
  mkdirSync(join(archivo, '..'), { recursive: true, mode: 0o700 })
  writeFileSync(archivo, JSON.stringify(ta), { mode: 0o600 })
  chmodSync(archivo, 0o600)
}

const pesos = (centavos: number) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(centavos / 100)

function hoyArca(): string {
  const local = new Date(Date.now() - 3 * 3_600_000)
  return local.toISOString().slice(0, 10).replaceAll('-', '')
}

async function main() {
  const ambiente = (process.env.ARCA_AMBIENTE?.trim() || 'homologacion') as AmbienteArca
  if (ambiente !== 'homologacion' && ambiente !== 'produccion') {
    salir('ARCA_AMBIENTE tiene que ser homologacion o produccion')
  }
  const cuit = requerida('ARCA_CUIT').replaceAll('-', '')
  const errorCuit = validarCuit(cuit)
  if (errorCuit) salir(`ARCA_CUIT: ${errorCuit}`)
  const puntoVenta = Number(requerida('ARCA_PUNTO_VENTA'))
  if (!Number.isInteger(puntoVenta) || puntoVenta < 1 || puntoVenta > 99_998) {
    salir('ARCA_PUNTO_VENTA tiene que ser un número de punto de venta (1 a 99998)')
  }
  const emitir = process.argv.includes('--emitir')
  const anular = argumento('--anular')
  if (emitir && anular) salir('Usá --emitir o --anular, no los dos')
  const letra = (argumento('--tipo') ?? 'C').toUpperCase()
  if (letra !== 'B' && letra !== 'C') salir('--tipo tiene que ser B o C')
  const montoPesos = Number((argumento('--monto') ?? '1').replace(',', '.'))
  const monto = Math.round(montoPesos * 100)
  if (!Number.isFinite(montoPesos) || monto < 1) salir('--monto tiene que ser un importe en pesos')
  const numeroAnular = anular === undefined ? undefined : Number(anular)
  if (numeroAnular !== undefined && (!Number.isInteger(numeroAnular) || numeroAnular < 1)) {
    salir('--anular necesita el número de la factura')
  }
  if ((emitir || anular) && ambiente === 'produccion') {
    if (!process.argv.includes('--confirmar-produccion')) {
      salir('En producción el comprobante es real: agregá --confirmar-produccion')
    }
    if (monto > 1_000_00) salir('En producción la prueba es de $1.000 como máximo')
  }

  console.log(`ARCA ${ambiente.toUpperCase()} · CUIT ${cuit} · punto de venta ${puntoVenta}`)

  paso('1. Certificado')
  const certPem = readFileSync(ruta('ARCA_CERT_PATH'), 'utf8')
  const keyPem = readFileSync(ruta('ARCA_KEY_PATH'), 'utf8')
  const cert = forge.pki.certificateFromPem(certPem)
  const sujeto = String(cert.subject.getField({ name: 'serialNumber' })?.value ?? '')
  const emisor = String(cert.issuer.getField('CN')?.value ?? '')
  const vence = cert.validity.notAfter
  ok(
    `${sujeto || 'sin serialNumber'} · emitido por "${emisor}" · vence ${vence.toLocaleDateString('es-AR')}`,
  )
  if (!sujeto.includes(cuit)) salir(`El certificado es de "${sujeto}", no del CUIT ${cuit}`)
  if (vence.getTime() < Date.now()) salir('El certificado está vencido')
  const llave = forge.pki.privateKeyFromPem(keyPem) as forge.pki.rsa.PrivateKey
  const publica = cert.publicKey as forge.pki.rsa.PublicKey
  if (llave.n.compareTo(publica.n) !== 0) salir('La clave privada no corresponde al certificado')
  ok('La clave privada corresponde al certificado')

  paso('2. Servidores de ARCA (FEDummy)')
  const salud = await feDummy(ambiente)
  ok(`app ${salud.appServer} · base ${salud.dbServer} · auth ${salud.authServer}`)

  paso('3. Autenticación (WSAA)')
  const archivo = archivoTa(cuit, ambiente)
  let ta = taGuardado(archivo)
  if (ta) {
    ok(`Ticket de acceso guardado, vigente hasta ${ta.expiracion}`)
  } else {
    try {
      ta = await loginCms({ ambiente, certPem, keyPem })
    } catch (e) {
      if (e instanceof ArcaError && e.codigo === 'coe.alreadyAuthenticated') {
        salir(
          'ARCA ya entregó un ticket de acceso para este certificado (probablemente a otra app, ' +
            'como facturarARCA) y no da otro hasta que venza (~12 h). El certificado funciona.',
        )
      }
      throw e
    }
    guardarTa(archivo, ta)
    ok(`Autenticado. Ticket vigente hasta ${ta.expiracion}`)
  }
  const credenciales = { ticket: ta, cuit }

  paso('4. Puntos de venta habilitados para web services (FEParamGetPtosVenta)')
  const puntos = await puntosVentaWs(ambiente, credenciales)
  if (puntos.length === 0) {
    console.log('  · Ninguno. Hay que dar de alta uno "RECE para aplicativo y web services".')
  }
  for (const p of puntos) {
    const estado = p.baja ? `dado de baja el ${p.baja}` : p.bloqueado ? 'bloqueado' : 'activo'
    const marca = p.numero === puntoVenta ? ' ← ARCA_PUNTO_VENTA' : ''
    console.log(`  · n.º ${p.numero} · ${p.emisionTipo} · ${estado}${marca}`)
  }
  const habilitado = puntos.some((p) => p.numero === puntoVenta && !p.bloqueado && !p.baja)
  if (!habilitado) {
    console.log(`  · El punto de venta ${puntoVenta} NO está habilitado para web services.`)
  }

  paso('5. Último comprobante autorizado (FECompUltimoAutorizado)')
  const ultimos = new Map<TipoComprobante, number>()
  for (const [nombre, tipo] of [
    ['Factura B', TIPO_COMPROBANTE.facturaB],
    ['Factura C', TIPO_COMPROBANTE.facturaC],
  ] as const) {
    try {
      const n = await ultimoComprobante(ambiente, credenciales, puntoVenta, tipo)
      ultimos.set(tipo, n)
      ok(`${nombre}: ${n === 0 ? 'ninguna emitida todavía' : `n.º ${n}`}`)
    } catch (e) {
      if (!(e instanceof ArcaError)) throw e
      console.log(`  · ${nombre}: ${e.message}`)
    }
  }

  if ((emitir || numeroAnular !== undefined) && !habilitado) {
    salir(`No se emite nada: el punto de venta ${puntoVenta} no está habilitado para web services`)
  }

  if (!emitir && numeroAnular === undefined) {
    console.log('\nListo: el certificado funciona contra ARCA. No se emitió ningún comprobante.')
    return
  }

  const esB = letra === 'B'
  const factura = esB ? TIPO_COMPROBANTE.facturaB : TIPO_COMPROBANTE.facturaC
  const real = ambiente === 'produccion' ? ' (REAL)' : ''

  if (emitir) {
    const ultimo = ultimos.get(factura)
    if (ultimo === undefined) salir(`No se pudo leer el último número de Factura ${letra}`)
    const iva = esB ? Math.round((monto * 21) / 121) : 0
    paso(`6. Factura ${letra}${real} por ${pesos(monto)} a consumidor final (FECAESolicitar)`)
    const r = await solicitarCae(ambiente, credenciales, {
      puntoVenta,
      tipo: factura,
      numero: ultimo + 1,
      fecha: hoyArca(),
      total: monto,
      iva,
    })
    for (const o of r.observaciones) console.log(`  · ${o}`)
    if (!r.aprobado) salir(`ARCA rechazó la Factura ${letra} n.º ${ultimo + 1}`)
    ok(`Factura ${letra} n.º ${ultimo + 1} aprobada · CAE ${r.cae} · vence ${r.vencimiento}`)
    console.log(
      `\nPara anularla: pnpm arca:probar --anular ${ultimo + 1} --tipo ${letra}${real && ' --confirmar-produccion'}`,
    )
    return
  }

  const numero = numeroAnular as number
  const nota = esB ? TIPO_COMPROBANTE.notaCreditoB : TIPO_COMPROBANTE.notaCreditoC
  paso(`6. Factura ${letra} n.º ${numero} (FECompConsultar)`)
  const original = await consultarComprobante(ambiente, credenciales, puntoVenta, factura, numero)
  ok(`Del ${original.fecha} por ${pesos(original.total)} · CAE ${original.cae}`)
  const ultimaNota = await ultimoComprobante(ambiente, credenciales, puntoVenta, nota)
  paso(`7. Nota de crédito ${letra}${real} n.º ${ultimaNota + 1} que la anula (FECAESolicitar)`)
  const r = await solicitarCae(ambiente, credenciales, {
    puntoVenta,
    tipo: nota,
    numero: ultimaNota + 1,
    fecha: hoyArca(),
    total: original.total,
    iva: original.iva,
    asociado: { tipo: factura, puntoVenta, numero, fecha: original.fecha, cuit },
  })
  for (const o of r.observaciones) console.log(`  · ${o}`)
  if (!r.aprobado) salir(`ARCA rechazó la nota de crédito ${letra} n.º ${ultimaNota + 1}`)
  ok(`Nota de crédito ${letra} n.º ${ultimaNota + 1} aprobada · CAE ${r.cae}`)
}

main().catch((e: unknown) => {
  if (e instanceof ArcaError) salir(`ARCA: ${e.message}${e.codigo ? ` (${e.codigo})` : ''}`)
  if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError'))
    salir('ARCA no respondió en 30 s')
  salir(e instanceof Error ? e.message : String(e))
})
