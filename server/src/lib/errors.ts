/**
 * Custom error classes and error handling utilities
 */

import { Request, Response, NextFunction, RequestHandler } from 'express'
import { ZodError } from 'zod'

/**
 * Standard error response format
 */
export interface ErrorResponse {
  error: {
    code: string
    message: string
    details?: unknown
    requestId?: string
  }
}

/**
 * Custom API error class with status code and error code
 */
export class ApiError extends Error {
  public readonly statusCode: number
  public readonly code: string
  public readonly details?: unknown

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message)
    this.statusCode = statusCode
    this.code = code
    this.details = details
    this.name = 'ApiError'

    // Maintains proper stack trace for where error was thrown
    Error.captureStackTrace(this, this.constructor)
  }

  /**
   * Create a 400 Bad Request error
   */
  static badRequest(message: string, details?: unknown): ApiError {
    return new ApiError(400, 'BAD_REQUEST', message, details)
  }

  /**
   * Create a 401 Unauthorized error
   */
  static unauthorized(message = 'Authentication required'): ApiError {
    return new ApiError(401, 'UNAUTHORIZED', message)
  }

  /**
   * Create a 403 Forbidden error
   */
  static forbidden(message = 'Access denied'): ApiError {
    return new ApiError(403, 'FORBIDDEN', message)
  }

  /**
   * Create a 404 Not Found error
   */
  static notFound(resource = 'Resource'): ApiError {
    return new ApiError(404, 'NOT_FOUND', `${resource} not found`)
  }

  /**
   * Create a 409 Conflict error
   */
  static conflict(message: string): ApiError {
    return new ApiError(409, 'CONFLICT', message)
  }

  /**
   * Create a 422 Unprocessable Entity error
   */
  static unprocessable(message: string, details?: unknown): ApiError {
    return new ApiError(422, 'UNPROCESSABLE_ENTITY', message, details)
  }

  /**
   * Create a 429 Too Many Requests error
   */
  static tooManyRequests(message = 'Rate limit exceeded'): ApiError {
    return new ApiError(429, 'TOO_MANY_REQUESTS', message)
  }

  /**
   * Create a 500 Internal Server Error
   */
  static internal(message = 'Internal server error'): ApiError {
    return new ApiError(500, 'INTERNAL_ERROR', message)
  }

  /**
   * Create a 501 Not Implemented error
   */
  static notImplemented(feature = 'This feature'): ApiError {
    return new ApiError(501, 'NOT_IMPLEMENTED', `${feature} is not yet implemented`)
  }

  /**
   * Create a 503 Service Unavailable error
   */
  static serviceUnavailable(service = 'Service'): ApiError {
    return new ApiError(503, 'SERVICE_UNAVAILABLE', `${service} is temporarily unavailable`)
  }
}

/**
 * Generate a unique request ID for error tracking
 */
function generateRequestId(): string {
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`
}

// ============================================================================
// Error Message Sanitization
// ============================================================================

/**
 * SECURITY: Patterns that indicate sensitive information in error messages
 * These patterns will trigger sanitization to prevent information disclosure
 */
const SENSITIVE_PATTERNS = [
  /api[_-]?key/i,                    // API keys
  /sk-[a-zA-Z0-9]{20,}/,             // OpenAI/Anthropic style secret keys
  /password/i,                        // Password references
  /secret/i,                          // Secret references
  /token/i,                           // Token references (be careful with this one)
  /credential/i,                      // Credential references
  /quota/i,                           // Quota information (reveals billing info)
  /billing/i,                         // Billing information
  /insufficient[_-]?funds/i,          // Payment issues
  /rate[_-]?limit/i,                  // Rate limiting details
  /internal[_-]?server/i,             // Internal server details
  /database[_-]?connection/i,         // Database connection strings
  /connection[_-]?string/i,           // Connection strings
  /postgres:|mysql:|mongodb:/i,       // Database URLs
  /supabase[_-]?url/i,               // Supabase URLs
  /Bearer\s+[A-Za-z0-9\-_]+/,        // Bearer tokens in messages
  /authorization/i,                   // Authorization details
  /private[_-]?key/i,                // Private keys
  /signing[_-]?key/i,                // Signing keys
]

/**
 * SECURITY: Sanitize error messages to prevent sensitive information disclosure
 * In production, sensitive error messages are replaced with generic ones
 * The original error is logged server-side for debugging
 *
 * @param message - The original error message
 * @param requestId - The request ID for correlation in logs
 * @returns Sanitized error message safe for client response
 */
export function sanitizeErrorMessage(message: string, requestId?: string): string {
  // In development, return full error messages for debugging
  if (process.env.NODE_ENV === 'development') {
    return message
  }

  // Check if message contains sensitive patterns
  for (const pattern of SENSITIVE_PATTERNS) {
    if (pattern.test(message)) {
      // Log the sensitive error server-side for debugging
      console.error(`[${requestId || 'unknown'}] Sanitized sensitive error: ${message}`)
      return 'An internal error occurred. Please try again later.'
    }
  }

  // Additional check: if message is very long, it might contain stack traces or internal details
  if (message.length > 500) {
    console.error(`[${requestId || 'unknown'}] Sanitized long error: ${message}`)
    return 'An error occurred while processing your request.'
  }

  return message
}

/**
 * Format Zod validation errors into a readable format
 */
function formatZodError(error: ZodError): { field: string; message: string }[] {
  return error.errors.map((err) => ({
    field: err.path.join('.'),
    message: err.message,
  }))
}

/**
 * Global error handler middleware
 * Handles ApiError, ZodError, and unknown errors consistently
 * SECURITY: All error messages are sanitized before being sent to the client
 */
export function errorHandler(
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const requestId = generateRequestId()

  // Log FULL error server-side for debugging (never sent to client)
  console.error(`[${requestId}] Error:`, {
    name: err.name,
    message: err.message,
    stack: process.env.NODE_ENV === 'development' ? err.stack : undefined,
    path: req.path,
    method: req.method,
  })

  // Handle known ApiError
  if (err instanceof ApiError) {
    // SECURITY: Sanitize even ApiError messages to prevent accidental exposure
    const sanitizedMessage = sanitizeErrorMessage(err.message, requestId)
    const response: ErrorResponse = {
      error: {
        code: err.code,
        message: sanitizedMessage,
        details: err.details,
        requestId,
      },
    }
    res.status(err.statusCode).json(response)
    return
  }

  // Handle Zod validation errors
  if (err instanceof ZodError) {
    const response: ErrorResponse = {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: formatZodError(err),
        requestId,
      },
    }
    res.status(400).json(response)
    return
  }

  // Handle unknown errors
  // SECURITY: Always sanitize unknown errors - they may contain sensitive info
  const sanitizedMessage = sanitizeErrorMessage(err.message, requestId)
  const response: ErrorResponse = {
    error: {
      code: 'INTERNAL_ERROR',
      message:
        process.env.NODE_ENV === 'production'
          ? 'An unexpected error occurred'
          : sanitizedMessage,
      requestId,
    },
  }
  res.status(500).json(response)
}

/**
 * 404 Not Found handler for unmatched routes
 */
export function notFoundHandler(req: Request, res: Response): void {
  const response: ErrorResponse = {
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.path} not found`,
    },
  }
  res.status(404).json(response)
}

/**
 * Async handler wrapper to catch errors in async route handlers
 * Works with both standard Express Request and extended request types
 * Usage: router.get('/path', asyncHandler(async (req, res) => { ... }))
 */
export function asyncHandler<T extends Request = Request>(
  fn: (req: T, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req as T, res, next)).catch(next)
  }
}
