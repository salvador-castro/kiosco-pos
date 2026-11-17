#!/usr/bin/env node
// Bumps the desktop app version in the three places it lives, keeping them in sync:
//   apps/desktop/package.json, apps/desktop/src-tauri/tauri.conf.json, apps/desktop/src-tauri/Cargo.toml
//
//   pnpm version:desktop            → patch bump (0.1.0 → 0.1.1)
//   pnpm version:desktop 0.2.0      → explicit version
//
// Cargo.lock picks up the new version on the next cargo build/check.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const raiz = fileURLToPath(new URL('..', import.meta.url))
const archivos = {
  pkg: `${raiz}apps/desktop/package.json`,
  tauri: `${raiz}apps/desktop/src-tauri/tauri.conf.json`,
  cargo: `${raiz}apps/desktop/src-tauri/Cargo.toml`,
}

const leer = (f) => readFileSync(f, 'utf8')
const actual = JSON.parse(leer(archivos.pkg)).version
const versiones = {
  tauri: JSON.parse(leer(archivos.tauri)).version,
  cargo: /^version = "([^"]+)"/m.exec(leer(archivos.cargo))?.[1],
}
if (versiones.tauri !== actual || versiones.cargo !== actual) {
  console.error(
    `Versiones desincronizadas: package.json ${actual}, tauri.conf.json ${versiones.tauri}, Cargo.toml ${versiones.cargo}`,
  )
  process.exit(1)
}

const pedida = process.argv[2]
let nueva
if (pedida) {
  if (!/^\d+\.\d+\.\d+$/.test(pedida)) {
    console.error(`Versión inválida: ${pedida} (formato X.Y.Z)`)
    process.exit(1)
  }
  nueva = pedida
} else {
  const [ma, mi, pa] = actual.split('.').map(Number)
  nueva = `${ma}.${mi}.${pa + 1}`
}

const reemplazarJson = (f) =>
  writeFileSync(f, leer(f).replace(/("version":\s*")[^"]+(")/, `$1${nueva}$2`))
reemplazarJson(archivos.pkg)
reemplazarJson(archivos.tauri)
writeFileSync(
  archivos.cargo,
  leer(archivos.cargo).replace(/^version = "[^"]+"/m, `version = "${nueva}"`),
)
console.log(`Versión de la app desktop: ${actual} → ${nueva}`)
