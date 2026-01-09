/**
 * Common type definitions for the IA Near Me server
 */

// ============================================================================
// User & Auth Types
// ============================================================================

/**
 * Authenticated user information attached to requests
 */
export interface AuthUser {
  id: string
  email: string
  agentId?: string
  agencyId?: string
}

/**
 * User role types
 */
export type UserRole = 'client' | 'agent' | 'agency_admin' | 'super_admin'

// ============================================================================
// Database Entity Types
// ============================================================================

/**
 * Agency entity
 */
export interface Agency {
  id: string
  name: string
  slug: string
  logoUrl?: string
  primaryColor?: string
  customInstructions?: string
  greeting?: string
  createdAt: Date
  updatedAt: Date
}

/**
 * Agent entity
 */
export interface Agent {
  id: string
  userId: string
  agencyId?: string
  displayName: string
  email: string
  phone?: string
  bio?: string
  specialties?: string[]
  photoUrl?: string
  avatarUrl?: string
  customInstructions?: string
  greeting?: string
  voiceEnabled: boolean
  voiceId?: string
  settings?: Record<string, unknown>
  createdAt: Date
  updatedAt: Date
}

/**
 * Conversation entity
 */
export interface Conversation {
  id: string
  userId?: string
  agentId?: string
  agencyId?: string
  chatType: 'client' | 'agent' | 'agency'
  title?: string
  isVoice: boolean
  createdAt: Date
  updatedAt: Date
}

/**
 * Message entity
 */
export interface Message {
  id: string
  conversationId: string
  role: 'user' | 'assistant' | 'system'
  content: string
  metadata?: Record<string, unknown>
  createdAt: Date
}

/**
 * Document entity (for RAG)
 */
export interface Document {
  id: string
  agentId?: string
  agencyId?: string
  name: string
  type: 'pdf' | 'docx' | 'txt' | 'url'
  url?: string
  storagePath?: string
  status: 'pending' | 'processing' | 'completed' | 'failed'
  chunkCount?: number
  createdAt: Date
  updatedAt: Date
}

/**
 * Knowledge base entry (scraped content)
 */
export interface KnowledgeBase {
  id: string
  agentId?: string
  agencyId?: string
  sourceUrl: string
  title?: string
  content: string
  chunkIndex: number
  embedding?: number[]
  createdAt: Date
}

/**
 * Call log entity
 */
export interface CallLog {
  id: string
  conversationId: string
  roomName: string
  duration?: number
  status: 'active' | 'completed' | 'failed'
  transcript?: string
  recordingUrl?: string
  createdAt: Date
  endedAt?: Date
}

// ============================================================================
// Chat Types
// ============================================================================

/**
 * Chat context for personalization
 */
export interface ChatContext {
  chatType: 'client' | 'agent' | 'agency'
  agentId?: string
  agencyId?: string
  agent?: Agent
  agency?: Agency
  customInstructions?: string
  relevantDocuments?: string[]
}

/**
 * Chat message with metadata
 */
export interface ChatMessage {
  role: 'user' | 'assistant' | 'system'
  content: string
  timestamp: Date
  metadata?: {
    sources?: string[]
    confidence?: number
  }
}

// ============================================================================
// Pagination Types
// ============================================================================

/**
 * Paginated response wrapper
 */
export interface PaginatedResponse<T> {
  data: T[]
  pagination: {
    page: number
    limit: number
    total: number
    totalPages: number
    hasMore: boolean
  }
}

/**
 * Cursor-based pagination response
 */
export interface CursorPaginatedResponse<T> {
  data: T[]
  pagination: {
    cursor?: string
    limit: number
    hasMore: boolean
  }
}

// ============================================================================
// Service Response Types
// ============================================================================

/**
 * Generic service result type
 */
export type ServiceResult<T> =
  | { success: true; data: T }
  | { success: false; error: string; code?: string }

/**
 * Async operation status
 */
export interface AsyncOperationStatus {
  id: string
  status: 'pending' | 'processing' | 'completed' | 'failed'
  progress?: number
  result?: unknown
  error?: string
  createdAt: Date
  updatedAt: Date
}
