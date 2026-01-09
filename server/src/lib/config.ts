/**
 * Application configuration module
 * Loads and validates environment variables with type safety
 */

import { z } from 'zod'
import dotenv from 'dotenv'

// Ensure dotenv is loaded before validating config
dotenv.config()

const configSchema = z.object({
  // Server
  port: z.coerce.number().default(3001),
  nodeEnv: z.enum(['development', 'production', 'test']).default('development'),
  clientUrl: z.string().url().default('http://localhost:5173'),

  // Supabase
  supabaseUrl: z.string().url(),
  supabaseServiceRoleKey: z.string().min(1),
  databaseUrl: z.string().optional(),

  // Anthropic (Claude)
  anthropicApiKey: z.string().min(1),

  // OpenAI (for embeddings)
  openaiApiKey: z.string().optional(),

  // LiveKit (optional - voice features)
  livekitApiKey: z.string().optional(),
  livekitApiSecret: z.string().optional(),
  livekitUrl: z.string().optional(),
})

export type Config = z.infer<typeof configSchema>

/**
 * Load and validate configuration from environment variables
 * @throws {Error} If required environment variables are missing or invalid
 */
function loadConfig(): Config {
  const result = configSchema.safeParse({
    port: process.env.PORT,
    nodeEnv: process.env.NODE_ENV,
    clientUrl: process.env.CLIENT_URL,
    supabaseUrl: process.env.SUPABASE_URL,
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    databaseUrl: process.env.DATABASE_URL,
    anthropicApiKey: process.env.ANTHROPIC_API_KEY,
    openaiApiKey: process.env.OPENAI_API_KEY,
    livekitApiKey: process.env.LIVEKIT_API_KEY,
    livekitApiSecret: process.env.LIVEKIT_API_SECRET,
    livekitUrl: process.env.LIVEKIT_URL,
  })

  if (!result.success) {
    const errors = result.error.errors
      .map((e) => `  - ${e.path.join('.')}: ${e.message}`)
      .join('\n')
    throw new Error(`Configuration validation failed:\n${errors}`)
  }

  return result.data
}

/**
 * Validated application configuration
 * Access environment variables through this object for type safety
 */
export const config = loadConfig()

/**
 * Check if LiveKit voice features are enabled
 */
export const isLiveKitEnabled = !!(
  config.livekitApiKey &&
  config.livekitApiSecret &&
  config.livekitApiKey !== 'your-api-key'
)

/**
 * Check if we're in development mode
 */
export const isDevelopment = config.nodeEnv === 'development'

/**
 * Check if we're in production mode
 */
export const isProduction = config.nodeEnv === 'production'
