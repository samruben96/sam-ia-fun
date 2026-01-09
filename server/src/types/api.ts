/**
 * API Request and Response type definitions
 */

import { Request } from 'express'
import { AuthUser, Agent, Agency, Conversation, Message, Document, CallLog } from './index.js'

// ============================================================================
// Extended Express Request
// ============================================================================

/**
 * Express Request with authenticated user
 */
export interface AuthenticatedRequest extends Request {
  user: AuthUser
}

/**
 * Express Request with optional authenticated user
 */
export interface OptionalAuthRequest extends Request {
  user?: AuthUser
}

// ============================================================================
// Chat API Types
// ============================================================================

export interface SendMessageRequest {
  message: string
  conversationId?: string
  context?: {
    chatType: 'client' | 'agent' | 'agency'
    agentId?: string
    agencyId?: string
  }
}

export interface SendMessageResponse {
  conversationId: string
  messageId: string
  // Response is streamed via SSE
}

export interface ConversationListResponse {
  data: Array<{
    id: string
    title: string | null
    chatType: 'client' | 'agent' | 'agency'
    lastMessage?: string
    messageCount: number
    createdAt: string
    updatedAt: string
  }>
  pagination: {
    page: number
    limit: number
    total: number
    hasMore: boolean
  }
}

export interface ConversationDetailResponse {
  conversation: Conversation
  messages: Message[]
}

// ============================================================================
// Context/Document API Types
// ============================================================================

export interface UploadDocumentResponse {
  id: string
  name: string
  type: string
  status: 'pending' | 'processing'
  createdAt: string
}

export interface DocumentListResponse {
  data: Array<{
    id: string
    name: string
    type: string
    status: string
    chunkCount: number | null
    createdAt: string
  }>
  pagination: {
    page: number
    limit: number
    total: number
    hasMore: boolean
  }
}

export interface ScrapeUrlRequest {
  url: string
  maxDepth?: number
}

export interface ScrapeUrlResponse {
  id: string
  url: string
  status: 'pending' | 'processing'
  createdAt: string
}

export interface UpdateInstructionsRequest {
  instructions?: string
  greeting?: string
  personality?: string
}

export interface UpdateInstructionsResponse {
  success: true
  updatedAt: string
}

// ============================================================================
// Agent API Types
// ============================================================================

export interface GetAgentResponse {
  agent: Agent
  agency: Agency | null
  stats: {
    totalConversations: number
    totalDocuments: number
    totalCalls: number
  }
}

export interface UpdateAgentRequest {
  /** Display name (preferred field) */
  name?: string
  /** Display name (legacy support, use 'name' instead) */
  displayName?: string
  /** Phone number */
  phone?: string | null
  /** Biography/description */
  bio?: string | null
  /** List of specialties */
  specialties?: string[] | null
  /** Custom AI instructions */
  customInstructions?: string | null
  /** Avatar image URL */
  avatarUrl?: string | null
  /** Custom greeting message */
  greeting?: string | null
  /** Whether voice is enabled */
  voiceEnabled?: boolean
  /** Voice ID for TTS */
  voiceId?: string | null
  /** Additional settings */
  settings?: AgentSettings | null
}

export interface AgentSettings {
  notifications?: boolean
  emailAlerts?: boolean
  autoResponse?: boolean
  language?: string
  timezone?: string
  theme?: 'light' | 'dark' | 'system'
  [key: string]: unknown
}

export interface UpdateAgentResponse {
  agent: Agent
  updatedAt: string
}

// ============================================================================
// Voice API Types
// ============================================================================

export interface VoiceTokenRequest {
  roomName: string
  participantName: string
}

export interface VoiceTokenResponse {
  token: string
  url: string
  roomName: string
}

export interface CallListResponse {
  data: Array<{
    id: string
    roomName: string
    duration: number | null
    status: string
    hasTranscript: boolean
    createdAt: string
    endedAt: string | null
  }>
  pagination: {
    page: number
    limit: number
    total: number
    hasMore: boolean
  }
}

export interface CallDetailResponse {
  call: CallLog
  transcript?: string
  conversation?: Conversation
}

// ============================================================================
// Webhook Types
// ============================================================================

export interface LiveKitWebhookEvent {
  event: string
  room?: {
    name: string
    sid: string
  }
  participant?: {
    identity: string
    sid: string
  }
  track?: {
    type: string
    sid: string
  }
  createdAt: number
}

// ============================================================================
// Common Response Types
// ============================================================================

export interface SuccessResponse {
  success: true
  message?: string
}

export interface DeleteResponse {
  success: true
  deleted: true
}

export interface HealthCheckResponse {
  status: 'ok' | 'degraded' | 'down'
  timestamp: string
  version?: string
  services?: {
    database: 'ok' | 'error'
    ai: 'ok' | 'error'
    livekit?: 'ok' | 'error' | 'disabled'
  }
}
