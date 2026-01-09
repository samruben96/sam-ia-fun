/**
 * Chat-related type definitions for the Agent Chat system
 */

import type { Document } from './document'

/**
 * Attachment reference within a message
 */
export interface MessageAttachment {
  id: string
  documentId: string
  document?: Document
}

export interface Message {
  id: string
  conversationId: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
  /** Attachments included with this message */
  attachments?: MessageAttachment[]
}

export interface Conversation {
  id: string
  title: string
  agentId: string
  createdAt: string
  updatedAt: string
  lastMessage?: string
}

export interface StreamChunk {
  conversationId?: string
  content?: string
  done?: boolean
  error?: string
}

export interface ChatState {
  conversations: Conversation[]
  currentConversationId: string | null
  currentAgentId: string | null
  messages: Message[]
  isStreaming: boolean
  isLoadingConversations: boolean
  isLoadingMessages: boolean
  error: string | null
  streamingContent: string
  /** AbortController for canceling in-flight streaming requests */
  abortController: AbortController | null
}

export interface ChatActions {
  // Conversation actions
  loadConversations: () => Promise<void>
  selectConversation: (id: string | null) => Promise<void>
  createConversation: () => void
  deleteConversation: (id: string) => Promise<void>

  // Message actions
  sendMessage: (content: string) => Promise<void>
  appendStreamingContent: (content: string) => void
  finalizeStreamingMessage: (conversationId: string) => void
  /** Cancel the current streaming request */
  cancelStream: () => void

  // State actions
  setAgentId: (agentId: string | null) => void
  setIsStreaming: (isStreaming: boolean) => void
  setError: (error: string | null) => void
  clearMessages: () => void
  reset: () => void
}

export type ChatStore = ChatState & ChatActions
