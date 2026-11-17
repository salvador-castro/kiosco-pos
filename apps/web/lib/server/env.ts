import 'server-only'
import { z } from 'zod'

const schema = z.object({
  SUPABASE_URL: z.url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
})

let cached: z.infer<typeof schema> | undefined

/** Server-only env, validated lazily so `next build` doesn't need secrets. */
export function serverEnv() {
  cached ??= schema.parse(process.env)
  return cached
}
