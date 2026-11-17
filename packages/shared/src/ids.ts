import { v7 } from 'uuid'

/** Client-generated, time-ordered UUID v7 so terminals never collide. */
export function newId(): string {
  return v7()
}
