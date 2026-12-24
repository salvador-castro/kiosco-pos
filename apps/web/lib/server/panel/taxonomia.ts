/**
 * Categorías and proveedores management from the panel (create, rename, delete). Both are
 * pulled by the cajas, so their marcar_cambio trigger carries each change down on the next
 * sync. Deleting one unlinks it from the products that used it (they keep selling, now
 * without that categoría/proveedor). Every query is scoped by the session's comercio.
 */
import { and, eq, isNull } from 'drizzle-orm'
import { ApiError } from '../auth'
import { categorias, productos, proveedores } from '../db/schema'
import { errorPg } from '../db/errores'
import type { DbLike } from '../db/tipo'
import type { Actor } from './sedes'

type Tipo = 'categoria' | 'proveedor'
const TABLA = { categoria: categorias, proveedor: proveedores } as const
const REF = { categoria: productos.categoriaId, proveedor: productos.proveedorId } as const
const ETIQUETA = { categoria: 'La categoría', proveedor: 'El proveedor' } as const
const CLAVE = {
  categoria: 'categorias_nombre_key',
  proveedor: 'proveedores_nombre_key',
} as const

function duplicado(err: unknown, tipo: Tipo, nombre: string): never {
  const pg = errorPg(err)
  if (pg?.code === '23505' && pg.restriccion === CLAVE[tipo]) {
    throw new ApiError(409, 'duplicado', `Ya existe ${ETIQUETA[tipo].toLowerCase()} “${nombre}”`)
  }
  throw err
}

async function existe(db: DbLike, tipo: Tipo, actor: Actor, id: string) {
  const tabla = TABLA[tipo]
  const [row] = await db
    .select({ id: tabla.id })
    .from(tabla)
    .where(and(eq(tabla.id, id), eq(tabla.comercioId, actor.comercioId), isNull(tabla.deletedAt)))
  if (!row) throw new ApiError(404, 'inexistente', `${ETIQUETA[tipo]} no existe`)
}

export async function crearTaxonomia(
  db: DbLike,
  tipo: Tipo,
  actor: Actor,
  nombre: string,
): Promise<{ id: string }> {
  try {
    const [row] = await db
      .insert(TABLA[tipo])
      .values({ comercioId: actor.comercioId, nombre })
      .returning({ id: TABLA[tipo].id })
    return row!
  } catch (err) {
    duplicado(err, tipo, nombre)
  }
}

export async function renombrarTaxonomia(
  db: DbLike,
  tipo: Tipo,
  actor: Actor,
  id: string,
  nombre: string,
): Promise<void> {
  await existe(db, tipo, actor, id)
  const tabla = TABLA[tipo]
  try {
    await db
      .update(tabla)
      .set({ nombre })
      .where(and(eq(tabla.id, id), eq(tabla.comercioId, actor.comercioId)))
  } catch (err) {
    duplicado(err, tipo, nombre)
  }
}

export async function eliminarTaxonomia(
  db: DbLike,
  tipo: Tipo,
  actor: Actor,
  id: string,
  ahora = new Date(),
): Promise<void> {
  await existe(db, tipo, actor, id)
  const tabla = TABLA[tipo]
  await db.transaction(async (tx) => {
    // Unlink the products that used it, so no product points to a deleted row.
    await tx
      .update(productos)
      .set(tipo === 'categoria' ? { categoriaId: null } : { proveedorId: null })
      .where(and(eq(REF[tipo], id), eq(productos.comercioId, actor.comercioId)))
    await tx
      .update(tabla)
      .set({ deletedAt: ahora })
      .where(and(eq(tabla.id, id), eq(tabla.comercioId, actor.comercioId)))
  })
}
