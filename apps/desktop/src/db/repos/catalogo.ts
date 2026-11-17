import {
  categoriaSchema,
  newId,
  proveedorSchema,
  type CategoriaInput,
  type ProveedorInput,
} from '@kiosco/shared'
import { and, asc, count, eq, isNull, ne, sql } from 'drizzle-orm'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import type { Db } from '../proxy'
import { categorias, productos, proveedores } from '../schema'
import { ErrorNegocio, exigirPermiso, insertOutbox, iso, metaAlta, type Actor } from './comun'

// Categorías and proveedores share the same lifecycle: unique name among live rows,
// soft delete, blocked while live products reference them.

interface TablaCatalogo {
  tabla: typeof categorias | typeof proveedores
  nombreSync: 'categorias' | 'proveedores'
  etiqueta: string
  fk: SQLiteColumn
}

const CATEGORIAS: TablaCatalogo = {
  tabla: categorias,
  nombreSync: 'categorias',
  etiqueta: 'una categoría',
  fk: productos.categoriaId,
}
const PROVEEDORES: TablaCatalogo = {
  tabla: proveedores,
  nombreSync: 'proveedores',
  etiqueta: 'un proveedor',
  fk: productos.proveedorId,
}

async function nombreLibre(db: Db, t: TablaCatalogo, nombre: string, exceptoId?: string) {
  const fila = await db
    .select({ id: t.tabla.id })
    .from(t.tabla as SQLiteTable)
    .where(
      and(
        isNull(t.tabla.deletedAt),
        sql`lower(${t.tabla.nombre}) = lower(${nombre})`,
        exceptoId ? ne(t.tabla.id, exceptoId) : undefined,
      ),
    )
    .get()
  if (fila) throw new ErrorNegocio(`Ya existe ${t.etiqueta} llamado "${nombre}"`)
}

async function obtenerVivo<T extends TablaCatalogo>(db: Db, t: T, id: string) {
  const fila = await db
    .select()
    .from(t.tabla as SQLiteTable)
    .where(and(eq(t.tabla.id, id), isNull(t.tabla.deletedAt)))
    .get()
  if (!fila) throw new ErrorNegocio(`No existe ${t.etiqueta} con ese id`)
  return fila as T['tabla']['$inferSelect']
}

async function crear(db: Db, t: TablaCatalogo, valores: { nombre: string }, now: Date) {
  await nombreLibre(db, t, valores.nombre)
  const fila = { id: newId(), ...valores, ...metaAlta(now) }
  await db.batch([
    db.insert(t.tabla).values(fila),
    insertOutbox(db, t.nombreSync, fila.id, t.tabla, fila, now),
  ])
  return fila.id
}

async function actualizar(
  db: Db,
  t: TablaCatalogo,
  id: string,
  valores: { nombre: string },
  now: Date,
) {
  const anterior = await obtenerVivo(db, t, id)
  await nombreLibre(db, t, valores.nombre, id)
  const fila = { ...anterior, ...valores, updatedAt: iso(now), version: anterior.version + 1 }
  await db.batch([
    db.update(t.tabla).set(fila).where(eq(t.tabla.id, id)),
    insertOutbox(db, t.nombreSync, id, t.tabla, fila, now),
  ])
}

async function borrar(db: Db, t: TablaCatalogo, id: string, now: Date) {
  const anterior = await obtenerVivo(db, t, id)
  const uso = await db
    .select({ n: count() })
    .from(productos)
    .where(and(eq(t.fk, id), isNull(productos.deletedAt)))
    .get()
  if (uso && uso.n > 0) {
    throw new ErrorNegocio(
      `No se puede borrar: la usan ${uso.n} producto${uso.n === 1 ? '' : 's'}. Cambiales ${t.etiqueta.replace('una ', 'la ').replace('un ', 'el ')} primero.`,
    )
  }
  const fila = {
    ...anterior,
    deletedAt: iso(now),
    updatedAt: iso(now),
    version: anterior.version + 1,
  }
  await db.batch([
    db.update(t.tabla).set(fila).where(eq(t.tabla.id, id)),
    insertOutbox(db, t.nombreSync, id, t.tabla, fila, now),
  ])
}

/** Live rows with how many live products use each one. */
function listar(db: Db, t: TablaCatalogo) {
  const uso = db
    .select({ id: t.fk, n: count().as('n') })
    .from(productos)
    .where(isNull(productos.deletedAt))
    .groupBy(t.fk)
    .as('uso')
  return db
    .select({ fila: t.tabla, productos: sql<number>`coalesce(${uso.n}, 0)` })
    .from(t.tabla as SQLiteTable)
    .leftJoin(uso, eq(uso.id, t.tabla.id))
    .where(isNull(t.tabla.deletedAt))
    .orderBy(asc(sql`lower(${t.tabla.nombre})`))
}

// ---------------------------------------------------------------------------

export type Categoria = typeof categorias.$inferSelect & { productos: number }
export type Proveedor = typeof proveedores.$inferSelect & { productos: number }

export async function listarCategorias(db: Db): Promise<Categoria[]> {
  const filas = await listar(db, CATEGORIAS)
  return filas.map((f) => ({
    ...(f.fila as typeof categorias.$inferSelect),
    productos: f.productos,
  }))
}

export async function crearCategoria(
  db: Db,
  actor: Actor,
  input: CategoriaInput,
  now = new Date(),
) {
  await exigirPermiso(db, actor, 'catalogo.abm')
  return crear(db, CATEGORIAS, categoriaSchema.parse(input), now)
}

export async function actualizarCategoria(
  db: Db,
  actor: Actor,
  id: string,
  input: CategoriaInput,
  now = new Date(),
) {
  await exigirPermiso(db, actor, 'catalogo.abm')
  await actualizar(db, CATEGORIAS, id, categoriaSchema.parse(input), now)
}

export async function borrarCategoria(db: Db, actor: Actor, id: string, now = new Date()) {
  await exigirPermiso(db, actor, 'catalogo.abm')
  await borrar(db, CATEGORIAS, id, now)
}

export async function listarProveedores(db: Db): Promise<Proveedor[]> {
  const filas = await listar(db, PROVEEDORES)
  return filas.map((f) => ({
    ...(f.fila as typeof proveedores.$inferSelect),
    productos: f.productos,
  }))
}

export async function crearProveedor(
  db: Db,
  actor: Actor,
  input: ProveedorInput,
  now = new Date(),
) {
  await exigirPermiso(db, actor, 'catalogo.abm')
  return crear(db, PROVEEDORES, proveedorSchema.parse(input), now)
}

export async function actualizarProveedor(
  db: Db,
  actor: Actor,
  id: string,
  input: ProveedorInput,
  now = new Date(),
) {
  await exigirPermiso(db, actor, 'catalogo.abm')
  await actualizar(db, PROVEEDORES, id, proveedorSchema.parse(input), now)
}

export async function borrarProveedor(db: Db, actor: Actor, id: string, now = new Date()) {
  await exigirPermiso(db, actor, 'catalogo.abm')
  await borrar(db, PROVEEDORES, id, now)
}
