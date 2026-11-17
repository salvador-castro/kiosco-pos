import { describe, expect, it } from 'vitest'
import { newId } from './ids'

describe('newId', () => {
  it('genera UUID v7 ordenables por tiempo', () => {
    const a = newId()
    const b = newId()
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(a < b).toBe(true)
  })
})
