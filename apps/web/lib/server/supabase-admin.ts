import 'server-only'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { serverEnv } from './env'

let client: SupabaseClient | undefined

/**
 * service_role client: BYPASSES RLS. Only use it behind requireAuth()/apiRoute(),
 * and always scope queries with the comercio_id from the AuthContext.
 */
export function supabaseAdmin(): SupabaseClient {
  if (!client) {
    const env = serverEnv()
    client = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
  }
  return client
}
