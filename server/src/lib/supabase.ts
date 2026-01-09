import { createClient, SupabaseClient } from '@supabase/supabase-js'

/**
 * Get Supabase URL from environment
 */
function getSupabaseUrl(): string {
  const url = process.env.SUPABASE_URL
  if (!url) {
    throw new Error('Missing SUPABASE_URL environment variable')
  }
  return url
}

/**
 * Get Supabase service role key from environment
 */
function getSupabaseServiceKey(): string {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) {
    throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY environment variable')
  }
  return key
}

// Lazy-initialized Supabase client
let _supabase: SupabaseClient | null = null

/**
 * Service role client for backend operations (bypasses RLS)
 * Lazily initialized to ensure environment variables are loaded
 */
export const supabase: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    if (!_supabase) {
      _supabase = createClient(getSupabaseUrl(), getSupabaseServiceKey(), {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      })
    }
    return (_supabase as unknown as Record<string, unknown>)[prop as string]
  },
})

/**
 * Create a client with user's JWT for RLS-protected operations
 */
export function createUserClient(accessToken: string): SupabaseClient {
  return createClient(getSupabaseUrl(), getSupabaseServiceKey(), {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  })
}
