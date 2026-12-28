/**
 * Server health check for the panel operator: looks for things that need attention and
 * returns them as plain problems. The alert script (scripts/monitoreo.ts) emails them.
 * Pure query logic (no email, no env) so it can be tested with PGlite.
 */
import { and, asc, eq, inArray, isNull, lt } from 'drizzle-orm'
import { comprobantes } from '../db/schema'
import type { DbLike } from '../db/tipo'

export interface Problema {
  tipo: 'facturas_rechazadas' | 'facturas_atascadas'
  resumen: string
  detalle: string[]
}

export interface OpcionesSalud {
  ahora?: Date
  /** A voucher still unauthorized after this many minutes means ARCA or the connection is stuck. */
  atascoMinutos?: number
  /** How many examples to list per problem. */
  ejemplos?: number
}

const EN_CURSO = ['pendiente', 'en_proceso'] as const

export async function revisarSalud(db: DbLike, opc: OpcionesSalud = {}): Promise<Problema[]> {
  const ahora = opc.ahora ?? new Date()
  const atascoMin = opc.atascoMinutos ?? 30
  const limite = opc.ejemplos ?? 5
  const problemas: Problema[] = []

  // Rejected vouchers always need a human: they never authorize on their own.
  const rechazadas = await db
    .select({
      numero: comprobantes.numero,
      puntoVenta: comprobantes.puntoVenta,
      obs: comprobantes.observaciones,
    })
    .from(comprobantes)
    .where(and(eq(comprobantes.estado, 'rechazado'), isNull(comprobantes.deletedAt)))
    .orderBy(asc(comprobantes.createdAt))
  if (rechazadas.length > 0) {
    problemas.push({
      tipo: 'facturas_rechazadas',
      resumen: `${rechazadas.length} factura(s) rechazada(s) por ARCA`,
      detalle: rechazadas
        .slice(0, limite)
        .map((r) => `#${r.numero ?? '—'} (PV ${r.puntoVenta}): ${r.obs ?? 'sin detalle'}`),
    })
  }

  // Vouchers stuck pending/in-process past the threshold: ARCA down or no internet on the server.
  const corte = new Date(ahora.getTime() - atascoMin * 60_000)
  const atascadas = await db
    .select({ createdAt: comprobantes.createdAt })
    .from(comprobantes)
    .where(
      and(
        inArray(comprobantes.estado, [...EN_CURSO]),
        isNull(comprobantes.deletedAt),
        lt(comprobantes.createdAt, corte),
      ),
    )
    .orderBy(asc(comprobantes.createdAt))
  if (atascadas.length > 0) {
    const masViejo = atascadas[0]!.createdAt
    const edadMin = Math.round((ahora.getTime() - new Date(masViejo).getTime()) / 60_000)
    problemas.push({
      tipo: 'facturas_atascadas',
      resumen: `${atascadas.length} factura(s) sin autorizar hace más de ${atascoMin} min`,
      detalle: [
        `La más vieja espera hace ~${edadMin} min. Puede ser ARCA caído o el servidor sin internet.`,
      ],
    })
  }
  return problemas
}
