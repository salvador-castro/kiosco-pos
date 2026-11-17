// Seed cleanup logic, driver-agnostic so it can be tested against PGlite.
// `q(sql, params)` must run inside a transaction and resolve to an array of rows.

export const SEED = {
  comercio: '0193a000-0000-7000-8000-000000000001',
  terminal: '0193a000-0000-7000-8000-000000000101',
  cajero: '0193a000-0000-7000-8000-000000000201',
  cuitPrueba: '20111111112',
}

/**
 * @param {(sql: string, params?: unknown[]) => Promise<Record<string, any>[]>} q
 * @param {{ confirm: boolean, log?: (msg: string) => void }} opts
 * @returns {Promise<{ borrado: boolean, borraComercio: boolean }>}
 */
export async function limpiarSeed(q, { confirm, log = console.log }) {
  const [comercio] = await q('select id, razon_social, cuit from public.comercios where id = $1', [
    SEED.comercio,
  ])
  const [terminal] = await q('select id, nombre from public.terminales where id = $1', [
    SEED.terminal,
  ])
  const [cajero] = await q('select id, nombre from public.perfiles where id = $1', [SEED.cajero])
  const [{ eventos }] = await q(
    `select count(*)::int as eventos from public.eventos_seguridad
     where terminal_id = $1 or perfil_id = $2`,
    [SEED.terminal, SEED.cajero],
  )
  const otrosPerfiles = await q(
    'select nombre, rol from public.perfiles where comercio_id = $1 and id <> $2',
    [SEED.comercio, SEED.cajero],
  )
  const otrasTerminales = await q(
    'select nombre from public.terminales where comercio_id = $1 and id <> $2',
    [SEED.comercio, SEED.terminal],
  )

  if (!comercio && !terminal && !cajero) {
    log('No hay datos del seed. Nada que hacer.')
    return { borrado: false, borraComercio: false }
  }

  const borraComercio =
    Boolean(comercio) && otrosPerfiles.length === 0 && otrasTerminales.length === 0

  const hayQueBorrar = Boolean(cajero || terminal || eventos || borraComercio)
  log(hayQueBorrar ? 'Se borraría:' : 'No queda nada del seed para borrar.')
  if (cajero) log(`  - perfil   "${cajero.nombre}" (cajero PIN 4826)`)
  if (terminal) log(`  - terminal "${terminal.nombre}"`)
  if (eventos) log(`  - ${eventos} eventos de seguridad de la terminal/cajero demo`)
  if (borraComercio) log(`  - comercio "${comercio.razon_social}" (CUIT ${comercio.cuit})`)

  if (comercio && !borraComercio) {
    log(`\n⚠ El comercio demo "${comercio.razon_social}" NO se borra porque tiene datos reales:`)
    for (const p of otrosPerfiles) log(`    perfil ${p.nombre} (${p.rol})`)
    for (const t of otrasTerminales) log(`    terminal ${t.nombre}`)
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

  await q('delete from public.eventos_seguridad where terminal_id = $1 or perfil_id = $2', [
    SEED.terminal,
    SEED.cajero,
  ])
  await q('delete from public.perfiles where id = $1', [SEED.cajero])
  await q('delete from public.terminales where id = $1', [SEED.terminal])
  if (borraComercio) await q('delete from public.comercios where id = $1', [SEED.comercio])
  log('\n✔ Seed eliminado.')
  return { borrado: true, borraComercio }
}
