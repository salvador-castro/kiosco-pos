import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { validarFormatoPin } from './pin'
import { ROLES, type Rol } from './roles'

// The Supabase dev seed must only contain PINs that the app itself would accept.
const seedSql = readFileSync(
  fileURLToPath(new URL('../../../supabase/seed.sql', import.meta.url)),
  'utf8',
)

// Matches `'<rol>', extensions.crypt('<pin>'` inside the perfiles inserts.
const PIN_RE = /'([a-z]+)',\s*extensions\.crypt\('([^']*)'/g
const pinsSeed = [...seedSql.matchAll(PIN_RE)].map(([, rol = '', pin = '']) => ({ rol, pin }))

describe('PINs del seed de Supabase', () => {
  it('se encontraron todos los PINs hasheados con crypt()', () => {
    const totalCrypt = seedSql.match(/extensions\.crypt\(/g)?.length ?? 0
    expect(pinsSeed.length).toBeGreaterThan(0)
    expect(pinsSeed.length).toBe(totalCrypt)
  })

  it.each(pinsSeed)('$rol con PIN $pin cumple validarFormatoPin', ({ rol, pin }) => {
    expect(ROLES).toContain(rol)
    expect(validarFormatoPin(rol as Rol, pin)).toBeNull()
  })

  it('el comentario "PIN de prueba" coincide con el PIN hasheado', () => {
    const documentados = [...seedSql.matchAll(/PIN de prueba: (\d+)/g)].map(([, pin = '']) => pin)
    expect(documentados.sort()).toEqual(pinsSeed.map((p) => p.pin).sort())
  })
})
