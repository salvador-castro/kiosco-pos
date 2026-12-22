import { MutationObserver, onlineManager } from '@tanstack/react-query'
import { afterEach, describe, expect, it } from 'vitest'
import { crearQueryClient } from './query-client'

describe('crearQueryClient', () => {
  afterEach(() => onlineManager.setOnline(true))

  it('consulta y escribe la base local sin internet', async () => {
    onlineManager.setOnline(false)
    const qc = crearQueryClient()
    await expect(qc.fetchQuery({ queryKey: ['x'], queryFn: async () => 42 })).resolves.toBe(42)
    const m = new MutationObserver(qc, { mutationFn: async (n: number) => n + 1 })
    await expect(m.mutate(1)).resolves.toBe(2)
  })
})
