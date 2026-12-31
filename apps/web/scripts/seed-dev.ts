/**
 * Development seed — local only. Refuses to run unless DATABASE_URL points at localhost,
 * so it can never touch production. Loads credentials/ENCRYPTION_KEY from .env.development.local.
 *
 *   DATABASE_URL=postgres://albert@127.0.0.1:55432/albert_dev pnpm tsx scripts/seed-dev.ts
 *
 * Creates: sedes Medrano (2 cajas) y Campus (7 cajas); un usuario de cada rol (admin, dueño,
 * encargado, cajero) con al menos uno inactivo; productos, stock, turnos y ventas de hoy y del
 * mismo día de la semana pasada. Las credenciales de prueba se imprimen al final (base local).
 */
import { randomUUID } from 'node:crypto'
import { cifrar, claveDeEnv } from '../lib/server/cifrado'
import { hashPassword, hashPin } from '../lib/server/credenciales'
import * as schema from '../lib/server/db/schema'
import { conectar, describir } from './lib/db'
import { DEV_CLAVE, DEV_PIN, DEV_PIN_GESTION, DEV_TOTP_SECRET } from './dev-constants'

const CLAVE_ADMIN = DEV_CLAVE
const PIN = DEV_PIN
const PIN_GESTION = DEV_PIN_GESTION

function exigirLocal(url: string) {
  const host = new URL(url).hostname
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    console.error(`✖ El seed de desarrollo solo corre contra una base local. Host: ${host}`)
    process.exit(1)
  }
}

const cents = (pesos: number) => Math.round(pesos * 100)
const unidades = (n: number) => n * 1000
/** A Date today (or `diasAtras` days ago) at the given hour in local time. */
const alaHora = (diasAtras: number, hora: number, min = 0) => {
  const d = new Date()
  d.setDate(d.getDate() - diasAtras)
  d.setHours(hora, min, 0, 0)
  return d
}

async function main() {
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error('Falta DATABASE_URL')
    process.exit(1)
  }
  exigirLocal(url)
  claveDeEnv() // fail fast if ENCRYPTION_KEY is missing, before truncating anything
  const { db, cliente } = conectar()
  console.log(`Base: ${describir(url)}`)

  // Clean slate (local only): wipe business tables so the seed is idempotent.
  await cliente`
    truncate table
      venta_pagos, venta_items, ventas, movimientos_stock, turnos,
      producto_codigos, producto_sede, productos, categorias, proveedores,
      perfil_sedes, credenciales, sesiones, perfiles, cajas, sedes, comercios,
      eventos_panel
    restart identity cascade`

  // --- Comercio ---
  const comercioId = randomUUID()
  await db.insert(schema.comercios).values({
    id: comercioId,
    razonSocial: 'BUFFET ESTUDIANTIL S.R.L. (DEV)',
    condicionIva: 'exento',
  })

  // --- Sedes y cajas ---
  const medrano = randomUUID()
  const campus = randomUUID()
  await db.insert(schema.sedes).values([
    { id: medrano, comercioId, nombre: 'Medrano', codigo: 'MED' },
    { id: campus, comercioId, nombre: 'Campus', codigo: 'CAM' },
  ])
  const cajasMedrano = Array.from({ length: 2 }, (_, i) => ({
    id: randomUUID(),
    comercioId,
    sedeId: medrano,
    nombre: `Caja ${i + 1}`,
    numero: i + 1,
  }))
  const cajasCampus = Array.from({ length: 7 }, (_, i) => ({
    id: randomUUID(),
    comercioId,
    sedeId: campus,
    nombre: `Caja ${i + 1}`,
    numero: i + 1,
  }))
  await db.insert(schema.cajas).values([...cajasMedrano, ...cajasCampus])

  // --- Usuarios (uno por rol + un inactivo) ---
  const [pinHash, pinGestionHash, claveAdmin, claveDuenio] = await Promise.all([
    hashPin(PIN),
    hashPin(PIN_GESTION),
    hashPassword(CLAVE_ADMIN),
    hashPassword(CLAVE_ADMIN),
  ])
  const adminId = randomUUID()
  const duenioId = randomUUID()
  const encargadoId = randomUUID()
  const cajeroId = randomUUID()
  const inactivoId = randomUUID()
  await db.insert(schema.perfiles).values([
    {
      id: adminId,
      comercioId,
      nombre: 'Admin Prueba',
      email: 'admin@dev.local',
      rol: 'admin',
      pinHash: pinGestionHash,
    },
    {
      id: duenioId,
      comercioId,
      nombre: 'Dueño Prueba',
      email: 'duenio@dev.local',
      rol: 'duenio',
      pinHash: pinGestionHash,
    },
    {
      id: encargadoId,
      comercioId,
      nombre: 'Encargada Medrano',
      rol: 'encargado',
      pinHash: pinGestionHash,
    },
    { id: cajeroId, comercioId, nombre: 'Cajero Campus', rol: 'cajero', pinHash },
    {
      id: inactivoId,
      comercioId,
      nombre: 'Cajero Inactivo',
      rol: 'cajero',
      pinHash,
      activo: false,
    },
  ])
  // Known TOTP secret (encrypted at rest, per-perfil AAD) so the e2e suite logs in for real.
  const clave = claveDeEnv()
  const totpDe = (perfilId: string) => cifrar(DEV_TOTP_SECRET, clave, `totp:${perfilId}`)
  await db.insert(schema.credenciales).values([
    {
      perfilId: adminId,
      passwordHash: claveAdmin,
      totpSecreto: totpDe(adminId),
      totpConfirmadoEn: new Date(),
    },
    {
      perfilId: duenioId,
      passwordHash: claveDuenio,
      totpSecreto: totpDe(duenioId),
      totpConfirmadoEn: new Date(),
    },
  ])
  await db.insert(schema.perfilSedes).values([
    { comercioId, perfilId: encargadoId, sedeId: medrano },
    { comercioId, perfilId: cajeroId, sedeId: campus },
    { comercioId, perfilId: inactivoId, sedeId: campus },
  ])

  // --- Catálogo ---
  const catBebidas = randomUUID()
  const catSnacks = randomUUID()
  const catPan = randomUUID()
  await db.insert(schema.categorias).values([
    { id: catBebidas, comercioId, nombre: 'Bebidas' },
    { id: catSnacks, comercioId, nombre: 'Snacks' },
    { id: catPan, comercioId, nombre: 'Panadería' },
  ])
  await db.insert(schema.proveedores).values([
    { comercioId, nombre: 'Distribuidora Central', cuit: '30711111118' },
    { comercioId, nombre: 'Panificados del Sur' },
  ])
  const prods = [
    { nombre: 'Agua saborizada 500ml', cat: catBebidas, costo: 400, precio: 700, min: 5 },
    { nombre: 'Gaseosa lata', cat: catBebidas, costo: 800, precio: 1500, min: 8 },
    { nombre: 'Café con leche', cat: catBebidas, costo: 500, precio: 1200, min: 0 },
    { nombre: 'Alfajor triple', cat: catSnacks, costo: 450, precio: 900, min: 10 },
    { nombre: 'Papas fritas', cat: catSnacks, costo: 700, precio: 1300, min: 6 },
    { nombre: 'Sándwich de milanesa', cat: catPan, costo: 1200, precio: 2500, min: 4 },
    { nombre: 'Factura', cat: catPan, costo: 300, precio: 600, min: 12 },
  ].map((p) => ({ id: randomUUID(), ...p }))
  await db.insert(schema.productos).values(
    prods.map((p) => ({
      id: p.id,
      comercioId,
      nombre: p.nombre,
      categoriaId: p.cat,
      costo: cents(p.costo),
      precioVenta: cents(p.precio),
      stockMinimo: unidades(p.min),
    })),
  )

  // --- Stock inicial (ajuste) por sede; dejo algunos por debajo del mínimo ---
  const movs: (typeof schema.movimientosStock.$inferInsert)[] = []
  for (const sedeId of [medrano, campus]) {
    for (const [i, p] of prods.entries()) {
      // Un par de productos quedan en falta a propósito.
      const cantidad = i % 3 === 0 ? unidades(2) : unidades(40)
      movs.push({
        id: randomUUID(),
        comercioId,
        productoId: p.id,
        sedeId,
        tipo: 'ajuste',
        cantidad,
        motivo: 'Carga inicial (seed)',
        createdAt: alaHora(10, 9),
      })
    }
  }
  await db.insert(schema.movimientosStock).values(movs)

  // --- Turnos: uno de hoy (abierto) y uno de la semana pasada (cerrado) por sede ---
  const turnoMedHoy = randomUUID()
  const turnoMedSem = randomUUID()
  const turnoCamHoy = randomUUID()
  const turnoCamSem = randomUUID()
  await db.insert(schema.turnos).values([
    {
      id: turnoMedSem,
      comercioId,
      sedeId: medrano,
      cajaId: cajasMedrano[0]!.id,
      numero: 1,
      perfilId: encargadoId,
      abiertoEn: alaHora(7, 8),
      estado: 'cerrado',
      cerradoEn: alaHora(7, 18),
    },
    {
      id: turnoMedHoy,
      comercioId,
      sedeId: medrano,
      cajaId: cajasMedrano[0]!.id,
      numero: 2,
      perfilId: encargadoId,
      abiertoEn: alaHora(0, 8),
      estado: 'abierto',
    },
    {
      id: turnoCamSem,
      comercioId,
      sedeId: campus,
      cajaId: cajasCampus[0]!.id,
      numero: 1,
      perfilId: cajeroId,
      abiertoEn: alaHora(7, 8),
      estado: 'cerrado',
      cerradoEn: alaHora(7, 18),
    },
    {
      id: turnoCamHoy,
      comercioId,
      sedeId: campus,
      cajaId: cajasCampus[0]!.id,
      numero: 2,
      perfilId: cajeroId,
      abiertoEn: alaHora(0, 8),
      estado: 'abierto',
    },
  ])

  // --- Ventas de hoy y del mismo día de la semana pasada ---
  const medios = ['efectivo', 'debito', 'transferencia', 'qr_mp', 'credito'] as const
  const numeroPorCaja = new Map<string, number>()
  const ventas: (typeof schema.ventas.$inferInsert)[] = []
  const items: (typeof schema.ventaItems.$inferInsert)[] = []
  const pagos: (typeof schema.ventaPagos.$inferInsert)[] = []

  function agregarVenta(opts: {
    sedeId: string
    cajaId: string
    turnoId: string
    perfilId: string
    diasAtras: number
    hora: number
    lineas: { prodIdx: number; cant: number }[]
    medio: (typeof medios)[number]
  }) {
    const ventaId = randomUUID()
    const numero = (numeroPorCaja.get(opts.cajaId) ?? 0) + 1
    numeroPorCaja.set(opts.cajaId, numero)
    const fecha = alaHora(opts.diasAtras, opts.hora, (numero * 7) % 59)
    let subtotal = 0
    opts.lineas.forEach((l, orden) => {
      const p = prods[l.prodIdx]!
      const sub = cents(p.precio) * l.cant
      subtotal += sub
      items.push({
        id: randomUUID(),
        comercioId,
        ventaId,
        productoId: p.id,
        descripcion: p.nombre,
        cantidad: unidades(l.cant),
        unidadVenta: 'unidad',
        precioUnitario: cents(p.precio),
        alicuotaIvaBps: 2100,
        subtotal: sub,
        orden,
        createdAt: fecha,
      })
    })
    ventas.push({
      id: ventaId,
      comercioId,
      sedeId: opts.sedeId,
      cajaId: opts.cajaId,
      turnoId: opts.turnoId,
      perfilId: opts.perfilId,
      numero,
      fecha,
      subtotal,
      total: subtotal,
      estado: 'completada',
    })
    pagos.push({
      id: randomUUID(),
      comercioId,
      ventaId,
      medio: opts.medio,
      monto: subtotal,
      createdAt: fecha,
    })
  }

  // Generador: para cada día (hoy=0, semana pasada=7) varias ventas en ambas sedes.
  for (const diasAtras of [0, 7]) {
    const nVentas = diasAtras === 0 ? 11 : 8
    for (let k = 0; k < nVentas; k++) {
      const enMedrano = k % 2 === 0
      agregarVenta({
        sedeId: enMedrano ? medrano : campus,
        cajaId: enMedrano ? cajasMedrano[0]!.id : cajasCampus[0]!.id,
        turnoId: enMedrano
          ? diasAtras === 0
            ? turnoMedHoy
            : turnoMedSem
          : diasAtras === 0
            ? turnoCamHoy
            : turnoCamSem,
        perfilId: enMedrano ? encargadoId : cajeroId,
        diasAtras,
        hora: 9 + (k % 8),
        lineas: [
          { prodIdx: k % prods.length, cant: 1 + (k % 3) },
          ...(k % 3 === 0 ? [{ prodIdx: (k + 2) % prods.length, cant: 1 }] : []),
        ],
        medio: medios[k % medios.length]!,
      })
    }
  }
  await db.insert(schema.ventas).values(ventas)
  await db.insert(schema.ventaItems).values(items)
  await db.insert(schema.ventaPagos).values(pagos)

  const totalHoy = ventas.filter((v) => v.fecha! >= alaHora(0, 0)).reduce((s, v) => s + v.total!, 0)
  console.log(`✔ Seed listo: ${ventas.length} ventas (${items.length} ítems).`)
  console.log(
    `  Hoy: ${ventas.filter((v) => v.fecha! >= alaHora(0, 0)).length} ventas, total ${(totalHoy / 100).toLocaleString('es-AR')} pesos.`,
  )
  console.log('  Credenciales de prueba (base local):')
  console.log(`    admin  → admin@dev.local  / ${CLAVE_ADMIN}  (PIN ${PIN_GESTION})`)
  console.log(`    dueño  → duenio@dev.local / ${CLAVE_ADMIN}  (PIN ${PIN_GESTION})`)
  console.log(`    encargada / cajero → PIN de caja ${PIN}`)
  await cliente.end()
}

await main()
