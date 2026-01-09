/**
 * Request validation utilities using Zod
 */

import { Request, Response, NextFunction } from 'express'
import { z, ZodSchema } from 'zod'
import { ApiError } from './errors.js'

/**
 * Validation targets in a request
 */
interface ValidationSchema {
  body?: ZodSchema
  query?: ZodSchema
  params?: ZodSchema
}

/**
 * Creates a validation middleware that validates request body, query, and/or params
 * @param schema - Object containing Zod schemas for body, query, and/or params
 * @returns Express middleware function
 *
 * @example
 * router.post('/users',
 *   validate({
 *     body: z.object({ name: z.string(), email: z.string().email() })
 *   }),
 *   createUser
 * )
 */
export function validate(schema: ValidationSchema) {
  return async (
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (schema.body) {
        req.body = schema.body.parse(req.body)
      }
      if (schema.query) {
        req.query = schema.query.parse(req.query)
      }
      if (schema.params) {
        req.params = schema.params.parse(req.params)
      }
      next()
    } catch (error) {
      next(error)
    }
  }
}

// ============================================================================
// Common Validation Schemas
// ============================================================================

/**
 * UUID parameter validation schema
 */
export const uuidParamSchema = z.object({
  id: z.string().uuid('Invalid ID format'),
})

/**
 * Pagination query parameters schema
 */
export const paginationSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
})

/**
 * Cursor-based pagination schema
 */
export const cursorPaginationSchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
})

/**
 * Search query schema
 */
export const searchSchema = z.object({
  q: z.string().min(1).max(200).optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
})

/**
 * Date range filter schema
 */
export const dateRangeSchema = z.object({
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().optional(),
})

/**
 * Sort parameter schema factory
 * @param allowedFields - Array of field names that can be sorted
 */
export function sortSchema<T extends string>(allowedFields: readonly T[]) {
  return z.object({
    sortBy: z.enum(allowedFields as [T, ...T[]]).optional(),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
}

// ============================================================================
// Chat Validation Schemas
// ============================================================================

export const chatMessageSchema = z.object({
  message: z.string().min(1).max(10000),
  conversationId: z.string().uuid().optional(),
  context: z
    .object({
      chatType: z.enum(['client', 'agent', 'agency']).default('agent'),
      agentId: z.string().uuid().optional(),
      agencyId: z.string().uuid().optional(),
    })
    .optional(),
})

export const conversationIdParamSchema = z.object({
  id: z.string().uuid('Invalid conversation ID'),
})

/**
 * Conversation list query parameters schema
 * Extends pagination with optional agentId filter
 */
export const conversationListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  agentId: z.string().uuid('Invalid agent ID').optional(),
})

// ============================================================================
// Context/Document Validation Schemas
// ============================================================================

export const scrapeUrlSchema = z.object({
  url: z.string().url('Invalid URL format'),
  maxDepth: z.coerce.number().int().min(0).max(3).default(1),
})

export const customInstructionsSchema = z.object({
  instructions: z.string().max(5000).optional(),
  greeting: z.string().max(1000).optional(),
  personality: z.string().max(500).optional(),
})

// ============================================================================
// Agent Validation Schemas
// ============================================================================

/**
 * Agent settings schema for nested settings object
 */
export const agentSettingsSchema = z
  .object({
    notifications: z.boolean().optional(),
    emailAlerts: z.boolean().optional(),
    autoResponse: z.boolean().optional(),
    language: z.string().max(10).optional(),
    timezone: z.string().max(50).optional(),
    theme: z.enum(['light', 'dark', 'system']).optional(),
  })
  .passthrough() // Allow additional settings fields

/**
 * Update agent profile schema
 * Validates all updateable fields for agent profiles
 */
export const updateAgentSchema = z.object({
  // Name fields (name is preferred, displayName for legacy support)
  name: z.string().min(1).max(100).optional(),
  displayName: z.string().min(1).max(100).optional(),

  // Contact info
  phone: z
    .string()
    .max(20)
    .regex(/^[+]?[\d\s\-().]*$/, 'Invalid phone number format')
    .optional()
    .nullable(),

  // Profile info
  bio: z.string().max(2000).optional().nullable(),
  specialties: z.array(z.string().max(100)).max(20).optional().nullable(),

  // AI configuration
  customInstructions: z.string().max(5000).optional().nullable(),
  greeting: z.string().max(1000).optional().nullable(),

  // Media
  avatarUrl: z.string().url('Invalid avatar URL').max(500).optional().nullable(),

  // Voice settings
  voiceEnabled: z.boolean().optional(),
  voiceId: z.string().max(100).optional().nullable(),

  // Additional settings (flexible JSON object)
  settings: agentSettingsSchema.optional().nullable(),

  // Onboarding status (supports both camelCase and snake_case)
  onboardingCompleted: z.boolean().optional(),
  onboarding_completed: z.boolean().optional(),
})

// ============================================================================
// Voice Validation Schemas
// ============================================================================

export const voiceTokenSchema = z.object({
  roomName: z.string().min(1).max(100),
  participantName: z.string().min(1).max(100),
})

export const callIdParamSchema = z.object({
  id: z.string().uuid('Invalid call ID'),
})

// ============================================================================
// Type Exports
// ============================================================================

export type ChatMessageInput = z.infer<typeof chatMessageSchema>
export type ConversationListQueryInput = z.infer<typeof conversationListQuerySchema>
export type ScrapeUrlInput = z.infer<typeof scrapeUrlSchema>
export type CustomInstructionsInput = z.infer<typeof customInstructionsSchema>
export type UpdateAgentInput = z.infer<typeof updateAgentSchema>
export type VoiceTokenInput = z.infer<typeof voiceTokenSchema>
export type PaginationInput = z.infer<typeof paginationSchema>
export type CursorPaginationInput = z.infer<typeof cursorPaginationSchema>
