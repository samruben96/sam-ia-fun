/**
 * IA Near Me Backend API Server
 * Express.js application with TypeScript
 */

import express, { Request, Response, NextFunction } from 'express'
import cors from 'cors'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'

// Import config first - it loads dotenv internally
import { isLiveKitEnabled, isDevelopment, config } from './lib/config.js'

import routes from './routes/index.js'
import { errorHandler, notFoundHandler } from './lib/errors.js'

const app = express()
const PORT = config.port

// ============================================================================
// Security Middleware
// ============================================================================

// Helmet for security headers
app.use(helmet({
  contentSecurityPolicy: isDevelopment ? false : undefined,
}))

// CORS configuration
app.use(cors({
  origin: config.clientUrl,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID'],
}))

// ============================================================================
// Body Parsing
// ============================================================================

// JSON body parser with 10MB limit for document uploads
app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true, limit: '10mb' }))

// ============================================================================
// Request Logging
// ============================================================================

/**
 * Request logging middleware
 * Logs method, path, status, and response time
 */
app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now()
  const requestId = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`

  // Attach request ID for tracking
  req.headers['x-request-id'] = requestId

  res.on('finish', () => {
    const duration = Date.now() - start
    const logLevel = res.statusCode >= 400 ? 'warn' : 'info'

    console[logLevel === 'warn' ? 'warn' : 'log'](
      `[${requestId}] ${req.method} ${req.path} ${res.statusCode} ${duration}ms`,
    )
  })

  next()
})

// ============================================================================
// Rate Limiting
// ============================================================================

// Type for rate limiting key generator (uses 'any' due to express-rate-limit's internal typing)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RateLimitKeyGenerator = (req: any) => string

// General rate limiter for API routes
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // 100 requests per window
  message: {
    error: {
      code: 'TOO_MANY_REQUESTS',
      message: 'Too many requests, please try again later.',
    },
  },
  standardHeaders: true,
  legacyHeaders: false,
})

// Stricter rate limiter for auth-sensitive endpoints
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20, // 20 requests per window
  message: {
    error: {
      code: 'TOO_MANY_REQUESTS',
      message: 'Too many authentication attempts, please try again later.',
    },
  },
  standardHeaders: true,
  legacyHeaders: false,
})

// Key generator that extracts user ID from authenticated requests
const getUserKey: RateLimitKeyGenerator = (req) => req.user?.id || req.user?.agentId || req.ip || 'anonymous'

// Per-user rate limiter for chat messages
// 20 messages per minute per user to prevent abuse
const chatRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 20, // 20 messages per minute per user
  keyGenerator: getUserKey,
  message: {
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many messages. Please slow down.',
    },
  },
  standardHeaders: true,
  legacyHeaders: false,
})

// Per-user rate limiter for URL scraping (more restrictive)
// 5 scrapes per minute to prevent abuse and protect external sites
const scrapeRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 5, // 5 scrapes per minute per user
  keyGenerator: getUserKey,
  message: {
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many scrape requests. Please wait before scraping more URLs.',
    },
  },
  standardHeaders: true,
  legacyHeaders: false,
})

// Per-user rate limiter for document uploads
// 10 uploads per minute to prevent storage abuse
const uploadRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 10, // 10 uploads per minute per user
  keyGenerator: getUserKey,
  message: {
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many uploads. Please wait before uploading more files.',
    },
  },
  standardHeaders: true,
  legacyHeaders: false,
})

// Apply general rate limiter to all API routes
app.use('/api', apiLimiter)

// Apply per-user rate limiters to specific abuse-prone endpoints
app.use('/api/ia-me/chat/message', chatRateLimiter)
app.use('/api/ia-me/context/knowledge-base/scrape', scrapeRateLimiter)
app.use('/api/ia-me/context/scrape', scrapeRateLimiter) // Legacy scrape endpoint
app.use('/api/ia-me/context/documents', uploadRateLimiter)
app.use('/api/ia-me/context/knowledge-base', uploadRateLimiter) // KB uploads

// ============================================================================
// Health Check
// ============================================================================

/**
 * GET /health
 * Health check endpoint for load balancers and monitoring
 */
app.get('/health', async (_req: Request, res: Response) => {
  const health = {
    status: 'ok' as const,
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    services: {
      livekit: isLiveKitEnabled ? 'ok' : 'disabled',
    },
  }

  res.json(health)
})

/**
 * GET /
 * Root endpoint - basic API info
 */
app.get('/', (_req: Request, res: Response) => {
  res.json({
    name: 'IA Near Me API',
    version: '0.1.0',
    documentation: '/api/ia-me',
  })
})

// ============================================================================
// API Routes
// ============================================================================

// Mount all API routes under /api/ia-me
app.use('/api/ia-me', routes)

// ============================================================================
// Error Handling
// ============================================================================

// 404 handler for unmatched routes
app.use(notFoundHandler)

// Global error handler
app.use(errorHandler)

// ============================================================================
// Server Startup
// ============================================================================

const server = app.listen(PORT, () => {
  console.log(`
================================================================================
  IA Near Me API Server
================================================================================
  Environment: ${config.nodeEnv}
  Port:        ${PORT}
  Client URL:  ${config.clientUrl}
  LiveKit:     ${isLiveKitEnabled ? 'Enabled' : 'Disabled'}
================================================================================
  API Base:    http://localhost:${PORT}/api/ia-me
  Health:      http://localhost:${PORT}/health
================================================================================
  `)
})

// ============================================================================
// Graceful Shutdown
// ============================================================================

/**
 * Handle graceful shutdown on SIGTERM/SIGINT
 * Closes server connections and exits cleanly
 */
function gracefulShutdown(signal: string) {
  console.log(`\n[${signal}] Shutting down gracefully...`)

  server.close((err) => {
    if (err) {
      console.error('Error during shutdown:', err)
      process.exit(1)
    }
    console.log('Server closed. Goodbye!')
    process.exit(0)
  })

  // Force exit after 5 seconds if graceful shutdown fails
  setTimeout(() => {
    console.error('Forced shutdown after timeout')
    process.exit(1)
  }, 5000)
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'))
process.on('SIGINT', () => gracefulShutdown('SIGINT'))

// Export for testing
export { app, server, authLimiter, chatRateLimiter, scrapeRateLimiter, uploadRateLimiter }
