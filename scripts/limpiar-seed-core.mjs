// Seed cleanup logic, driver-agnostic so it can be tested against PGlite.
// `q(sql, params)` must run inside a transaction and resolve to an array of rows.

export const SEED = {
  comercio: '0193a000-0000-7000-8000-000000000001',
  caja: '0193a000-0000-7000-8000-000000000101',
  sede: '0193a000-0000-7000-8000-000000000301',
  cajero: '0193a000-0000-7000-8000-000000000201',
  cuitPrueba: '20111111112',
}

/**
 * Removes the dev seed (cajero demo, Caja 1, sede Medrano and, if nothing real uses it, the
 * demo comercio with its sedes). Without `confirm` it only reports.
 *
 * @param {(sql: string, params?: unknown[]) => Promise<Record<string, any>[]>} q
 * @param {{ confirm: boolean, log?: (msg: string) => void }} opts
 * @returns {Promise<{ borrado: boolean, borraComercio: boolean }>}
 */
export async function limpiarSeed(q, { confirm, log = console.log }) {
  const [comercio] = await q('select id, razon_social, cuit from public.comercios where id = $1', [
    SEED.comercio,
  ])
  const [caja] = await q('select id, nombre from public.cajas where id = $1', [SEED.caja])
  const [sede] = await q('select id, nombre from public.sedes where id = $1', [SEED.sede])
  const [cajero] = await q('select id, nombre from public.perfiles where id = $1', [SEED.cajero])
  const [{ eventos }] = await q(
    `select count(*)::int as eventos from public.eventos_seguridad
     where caja_id = $1 or perfil_id = $2`,
    [SEED.caja, SEED.cajero],
  )
  const otrosPerfiles = await q(
    'select nombre, rol from public.perfiles where comercio_id = $1 and id <> $2',
    [SEED.comercio, SEED.cajero],
  )
  const otrasCajas = await q(
    'select nombre from public.cajas where comercio_id = $1 and id <> $2',
    [SEED.comercio, SEED.caja],
  )
  // The seed sede goes too, unless real cajas or assignments use it.
  const [{ usos: usosSede }] = await q(
    `select (select count(*) from public.cajas where sede_id = $1 and id <> $2)
          + (select count(*) from public.perfil_sedes where sede_id = $1 and perfil_id <> $3)
            as usos`,
    [SEED.sede, SEED.caja, SEED.cajero],
  )
  const borraSede = Boolean(sede) && Number(usosSede) === 0

  if (!comercio && !caja && !cajero && !sede) {
    log('No hay datos del seed. Nada que hacer.')
    return { borrado: false, borraComercio: false }
  }

  const borraComercio = Boolean(comercio) && otrosPerfiles.length === 0 && otrasCajas.length === 0

  const hayQueBorrar = Boolean(cajero || caja || eventos || borraSede || borraComercio)
  log(hayQueBorrar ? 'Se borraría:' : 'No queda nada del seed para borrar.')
  if (cajero) log(`  - perfil "${cajero.nombre}" (cajero PIN 4826) y sus sedes asignadas`)
  if (caja) log(`  - caja   "${caja.nombre}"`)
  if (borraSede) log(`  - sede   "${sede.nombre}"`)
  if (eventos) log(`  - ${eventos} eventos de seguridad de la caja/cajero demo`)
  if (borraComercio) {
    log(`  - comercio "${comercio.razon_social}" (CUIT ${comercio.cuit}) y sus sedes vacías`)
  }

  if (comercio && !borraComercio) {
    log(`\n⚠ El comercio demo "${comercio.razon_social}" NO se borra porque tiene datos reales:`)
    for (const p of otrosPerfiles) log(`    perfil ${p.nombre} (${p.rol})`)
    for (const c of otrasCajas) log(`    caja ${c.nombre}`)
    log('  Actualizá su razón social, CUIT y domicilio con los datos reales del comercio.')
    if (comercio.cuit === SEED.cuitPrueba) {
      log(`  (Todavía tiene el CUIT de prueba ${SEED.cuitPrueba}.)`)
    }
  }

  if (!hayQueBorrar) return { borrado: false, borraComercio: false }

  if (!confirm) {
    log('\nModo prueba: no se borró nada. Repetí con --confirm para aplicar.')
    return { borrado: false, borraComercio }
  }

  await q('delete from public.eventos_seguridad where caja_id = $1 or perfil_id = $2', [
    SEED.caja,
    SEED.cajero,
  ])
  await q('delete from public.perfil_sedes where perfil_id = $1', [SEED.cajero])
  await q('delete from public.perfiles where id = $1', [SEED.cajero])
  await q('delete from public.cajas where id = $1', [SEED.caja])
  if (borraSede) await q('delete from public.sedes where id = $1', [SEED.sede])
  if (borraComercio) {
    // Only empty sedes can be left at this point (no other cajas or perfiles).
    await q('delete from public.perfil_sedes where comercio_id = $1', [SEED.comercio])
    await q('delete from public.sedes where comercio_id = $1', [SEED.comercio])
    await q('delete from public.comercios where id = $1', [SEED.comercio])
  }
  log('\n✔ Seed eliminado.')
  return { borrado: true, borraComercio }
}
