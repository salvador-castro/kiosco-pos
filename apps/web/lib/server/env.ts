import 'server-only'
import { z } from 'zod'

const schema = z.object({
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, 'DATABASE_URL debe ser una URL postgres://…'),
})

let cached: z.infer<typeof schema> | undefined

/** Server-only env, validated lazily so `next build` doesn't need secrets. */
export function serverEnv() {
  cached ??= schema.parse(process.env)
  return cached
}
