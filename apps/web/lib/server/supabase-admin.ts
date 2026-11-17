import 'server-only'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { serverEnv } from './env'

let client: SupabaseClient | undefined

/**
 * Secret-key client (runs as service_role): BYPASSES RLS. Only use it behind requireAuth()/apiRoute(),
 * and always scope queries with the comercio_id from the AuthContext.
 */
export function supabaseAdmin(): SupabaseClient {
  if (!client) {
    const env = serverEnv()
    client = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
  }
  return client
}
