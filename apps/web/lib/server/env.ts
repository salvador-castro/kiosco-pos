import 'server-only'
import { z } from 'zod'

const schema = z.object({
  SUPABASE_URL: z.url(),
  SUPABASE_SECRET_KEY: z
    .string()
    .startsWith('sb_secret_', 'SUPABASE_SECRET_KEY debe ser una secret key (sb_secret_…)'),
})

let cached: z.infer<typeof schema> | undefined

/** Server-only env, validated lazily so `next build` doesn't need secrets. */
export function serverEnv() {
  cached ??= schema.parse(process.env)
  return cached
}
