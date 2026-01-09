import { supabase } from './supabase'
import type { Conversation, Message } from '@/types/chat'

const API_URL = import.meta.env.VITE_API_URL || ''

// ============================================================================
// API Response Types
// ============================================================================

/**
 * Standard API response wrapper
 */
export interface ApiResponse<T> {
  data?: T
  error?: string
}

/**
 * Response from the conversations list endpoint
 */
export interface ConversationsResponse {
  conversations: Conversation[]
  data?: Conversation[]
  pagination?: {
    page: number
    limit: number
    total: number
  }
}

/**
 * Response from getting a single conversation
 */
export interface ConversationResponse {
  conversation: Conversation
  messages: Message[]
}

/**
 * Response from sending a message (streaming)
 */
export interface SendMessageResponse {
  conversationId: string
  messageId?: string
}

/**
 * Response from document operations
 */
export interface DocumentResponse {
  id: string
  name: string
  size: number
  mimeType: string
  createdAt: string
}

/**
 * Response from document list
 */
export interface DocumentsResponse {
  documents: DocumentResponse[]
}

/**
 * Response from scrape operation
 */
export interface ScrapeResponse {
  success: boolean
  title?: string
  content?: string
  error?: string
}

/**
 * Response from LiveKit token request
 */
export interface VoiceTokenResponse {
  token: string
  roomName: string
}

/**
 * Agent profile data
 */
export interface AgentProfile {
  id: string
  userId?: string
  agencyId?: string
  name?: string
  email?: string
  phone?: string | null
  bio?: string | null
  specialties?: string[]
  customInstructions?: string
  onboarding_completed?: boolean
  createdAt?: string
  updatedAt?: string
}

/**
 * Agency data
 */
export interface AgencyProfile {
  id: string
  name: string
  settings?: Record<string, unknown>
}

/**
 * Agent API response (includes nested agent, agency, and stats)
 */
export interface AgentResponse {
  agent?: AgentProfile
  agency?: AgencyProfile
  stats?: {
    conversations?: number
    messages?: number
  }
  // Also support direct agent properties for backwards compatibility
  id?: string
  userId?: string
  agencyId?: string
  name?: string
  email?: string
  phone?: string | null
  bio?: string | null
  specialties?: string[]
  customInstructions?: string
  onboarding_completed?: boolean
  createdAt?: string
  updatedAt?: string
}

// ============================================================================
// Fetch Utilities
// ============================================================================

interface FetchOptions extends RequestInit {
  skipAuth?: boolean
}

/**
 * Fetch with authentication headers
 */
async function fetchWithAuth(url: string, options: FetchOptions = {}) {
  const { skipAuth = false, ...fetchOptions } = options

  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...fetchOptions.headers,
  }

  if (!skipAuth) {
    const { data: { session } } = await supabase.auth.getSession()
    if (session?.access_token) {
      ;(headers as Record<string, string>)['Authorization'] = `Bearer ${session.access_token}`
    }
  }

  const response = await fetch(`${API_URL}${url}`, {
    ...fetchOptions,
    headers,
  })

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({ error: 'Request failed' }))
    // Handle nested error objects and extract message string
    const errorMessage = typeof errorData.error === 'string'
      ? errorData.error
      : errorData.error?.message || errorData.message || JSON.stringify(errorData) || 'Request failed'
    throw new Error(errorMessage)
  }

  return response
}

/**
 * API client for chat endpoints
 */
export const chatApi = {
  /**
   * Send a message and receive streaming response
   * @param conversationId - Existing conversation ID or null for new conversation
   * @param message - The message content to send
   * @param onChunk - Callback for each streaming chunk
   * @param agentId - Optional agent ID for agent-specific chat
   * @param signal - Optional AbortSignal to cancel the request
   */
  async sendMessage(
    conversationId: string | null,
    message: string,
    onChunk: (chunk: string) => void,
    agentId?: string,
    signal?: AbortSignal
  ): Promise<SendMessageResponse> {
    const body: Record<string, unknown> = {
      message,
      ...(conversationId && { conversationId }),
    }

    // Add context with agentId if provided (required for unauthenticated requests)
    if (agentId) {
      body.context = { chatType: 'agent', agentId }
    }

    const response = await fetchWithAuth('/api/ia-me/chat/message', {
      method: 'POST',
      body: JSON.stringify(body),
      signal, // Pass AbortSignal to fetch
    })

    const reader = response.body?.getReader()
    if (!reader) throw new Error('No response body')

    const decoder = new TextDecoder()
    let newConversationId = conversationId

    try {
      while (true) {
        // Check if aborted before reading
        if (signal?.aborted) {
          reader.cancel()
          throw new DOMException('Request aborted', 'AbortError')
        }

        const { done, value } = await reader.read()
        if (done) break

        const text = decoder.decode(value)
        const lines = text.split('\n')

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const data = line.slice(6)
            if (data === '[DONE]') continue

            try {
              const parsed = JSON.parse(data)
              if (parsed.conversationId) {
                newConversationId = parsed.conversationId
              }
              if (parsed.content) {
                onChunk(parsed.content)
              }
            } catch {
              // Skip non-JSON lines
            }
          }
        }
      }
    } catch (error) {
      // Cancel the reader on any error
      reader.cancel()
      throw error
    }

    return { conversationId: newConversationId || '' }
  },

  /**
   * Get all conversations
   */
  async getConversations(agentId?: string): Promise<ConversationsResponse> {
    const params = new URLSearchParams()
    if (agentId) {
      params.set('agentId', agentId)
    }
    const query = params.toString()
    const url = `/api/ia-me/chat/conversations${query ? `?${query}` : ''}`
    const response = await fetchWithAuth(url)
    return response.json()
  },

  /**
   * Get a single conversation with messages
   */
  async getConversation(id: string): Promise<ConversationResponse> {
    const response = await fetchWithAuth(`/api/ia-me/chat/conversations/${id}`)
    return response.json()
  },

  /**
   * Delete a conversation
   */
  async deleteConversation(id: string): Promise<void> {
    await fetchWithAuth(`/api/ia-me/chat/conversations/${id}`, {
      method: 'DELETE',
    })
  },
}

/**
 * API client for context/document endpoints
 */
export const contextApi = {
  /**
   * Upload a document
   */
  async uploadDocument(file: File): Promise<DocumentResponse> {
    const formData = new FormData()
    formData.append('file', file)

    const { data: { session } } = await supabase.auth.getSession()

    const response = await fetch(`${API_URL}/api/ia-me/context/documents`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session?.access_token}`,
      },
      body: formData,
    })

    if (!response.ok) {
      const error = await response.json()
      throw new Error(error.error || 'Upload failed')
    }

    return response.json()
  },

  /**
   * Get all documents
   */
  async getDocuments(): Promise<DocumentsResponse> {
    const response = await fetchWithAuth('/api/ia-me/context/documents')
    return response.json()
  },

  /**
   * Delete a document
   */
  async deleteDocument(id: string): Promise<void> {
    await fetchWithAuth(`/api/ia-me/context/documents/${id}`, {
      method: 'DELETE',
    })
  },

  /**
   * Scrape a URL
   */
  async scrapeUrl(url: string): Promise<ScrapeResponse> {
    const response = await fetchWithAuth('/api/ia-me/context/scrape', {
      method: 'POST',
      body: JSON.stringify({ url }),
    })
    return response.json()
  },

  /**
   * Update custom instructions
   */
  async updateInstructions(instructions: string): Promise<{ success: boolean }> {
    const response = await fetchWithAuth('/api/ia-me/context/instructions', {
      method: 'PUT',
      body: JSON.stringify({ instructions }),
    })
    return response.json()
  },
}

/**
 * Call log response
 */
export interface CallLogResponse {
  id: string
  roomName: string
  participantName: string
  duration?: number
  status: 'pending' | 'active' | 'completed' | 'failed'
  transcript?: string
  createdAt: string
  endedAt?: string
}

/**
 * API client for voice endpoints
 */
export const voiceApi = {
  /**
   * Get LiveKit room token
   */
  async getToken(roomName: string, participantName: string): Promise<VoiceTokenResponse> {
    const response = await fetchWithAuth('/api/ia-me/voice/token', {
      method: 'POST',
      body: JSON.stringify({ roomName, participantName }),
    })
    return response.json()
  },

  /**
   * Get call history
   */
  async getCalls(): Promise<{ calls: CallLogResponse[] }> {
    const response = await fetchWithAuth('/api/ia-me/voice/calls')
    return response.json()
  },

  /**
   * Get call details
   */
  async getCall(id: string): Promise<CallLogResponse> {
    const response = await fetchWithAuth(`/api/ia-me/voice/calls/${id}`)
    return response.json()
  },
}

/**
 * Data for updating agent profile
 */
export interface UpdateAgentData {
  name?: string
  phone?: string | null
  bio?: string | null
  specialties?: string[]
  customInstructions?: string
  onboarding_completed?: boolean
}

/**
 * API client for agent endpoints
 */
export const agentApi = {
  /**
   * Get current agent profile
   */
  async getMe(): Promise<AgentResponse> {
    const response = await fetchWithAuth('/api/ia-me/agents/me')
    return response.json()
  },

  /**
   * Update agent profile
   */
  async updateMe(data: UpdateAgentData): Promise<AgentResponse> {
    const response = await fetchWithAuth('/api/ia-me/agents/me', {
      method: 'PUT',
      body: JSON.stringify(data),
    })
    return response.json()
  },
}

/**
 * Document status response type
 */
export interface DocumentStatusResponse {
  status: 'pending' | 'processing' | 'ready' | 'failed'
  error_message?: string
  chunk_count?: number
}

/**
 * API client for knowledge base endpoints
 */
export const knowledgeBaseApi = {
  /**
   * Get all knowledge base documents for the current agent
   */
  async getDocuments() {
    const response = await fetchWithAuth('/api/ia-me/context/documents?type=knowledge_base')
    return response.json()
  },

  /**
   * Get processing status for a specific document
   */
  async getDocumentStatus(documentId: string): Promise<DocumentStatusResponse> {
    const response = await fetchWithAuth(`/api/ia-me/context/documents/${documentId}/status`)
    return response.json()
  },

  /**
   * Upload a document to the knowledge base
   */
  async uploadDocument(file: File, onProgress?: (progress: number) => void) {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('document_type', 'knowledge_base')

    const { data: { session } } = await supabase.auth.getSession()

    // Use XMLHttpRequest for progress tracking
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()

      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable && onProgress) {
          const progress = Math.round((e.loaded / e.total) * 100)
          onProgress(progress)
        }
      })

      xhr.addEventListener('load', () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(JSON.parse(xhr.responseText))
        } else {
          try {
            const error = JSON.parse(xhr.responseText)
            reject(new Error(error.error || 'Upload failed'))
          } catch {
            reject(new Error('Upload failed'))
          }
        }
      })

      xhr.addEventListener('error', () => {
        reject(new Error('Network error during upload'))
      })

      xhr.open('POST', `${API_URL}/api/ia-me/context/documents`)
      xhr.setRequestHeader('Authorization', `Bearer ${session?.access_token}`)
      xhr.send(formData)
    })
  },

  /**
   * Delete a document from the knowledge base
   */
  async deleteDocument(id: string) {
    await fetchWithAuth(`/api/ia-me/context/documents/${id}`, {
      method: 'DELETE',
    })
  },

  /**
   * Generate or refresh knowledge summary
   */
  async generateSummary() {
    const response = await fetchWithAuth('/api/ia-me/context/summary', {
      method: 'POST',
    })
    return response.json()
  },

  /**
   * Get current knowledge summary
   */
  async getSummary() {
    const response = await fetchWithAuth('/api/ia-me/context/summary')
    return response.json()
  },

  /**
   * Get custom instructions
   */
  async getInstructions() {
    const response = await fetchWithAuth('/api/ia-me/context/instructions')
    return response.json()
  },

  /**
   * Update custom instructions
   */
  async updateInstructions(instructions: string) {
    const response = await fetchWithAuth('/api/ia-me/context/instructions', {
      method: 'PUT',
      body: JSON.stringify({ instructions }),
    })
    return response.json()
  },
}

/**
 * API client for chat attachment endpoints
 */
export const attachmentsApi = {
  /**
   * Get all attachments for a conversation
   */
  async getAttachments(conversationId: string) {
    const response = await fetchWithAuth(
      `/api/ia-me/context/documents?type=chat_attachment&conversation_id=${conversationId}`
    )
    return response.json()
  },

  /**
   * Get processing status for a specific attachment
   */
  async getAttachmentStatus(documentId: string): Promise<DocumentStatusResponse> {
    const response = await fetchWithAuth(`/api/ia-me/context/documents/${documentId}/status`)
    return response.json()
  },

  /**
   * Upload an attachment to a conversation
   */
  async uploadAttachment(
    conversationId: string,
    file: File,
    onProgress?: (progress: number) => void
  ) {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('document_type', 'chat_attachment')
    formData.append('conversation_id', conversationId)

    const { data: { session } } = await supabase.auth.getSession()

    // Use XMLHttpRequest for progress tracking
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()

      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable && onProgress) {
          const progress = Math.round((e.loaded / e.total) * 100)
          onProgress(progress)
        }
      })

      xhr.addEventListener('load', () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(JSON.parse(xhr.responseText))
        } else {
          try {
            const error = JSON.parse(xhr.responseText)
            reject(new Error(error.error || 'Upload failed'))
          } catch {
            reject(new Error('Upload failed'))
          }
        }
      })

      xhr.addEventListener('error', () => {
        reject(new Error('Network error during upload'))
      })

      xhr.open('POST', `${API_URL}/api/ia-me/context/documents`)
      xhr.setRequestHeader('Authorization', `Bearer ${session?.access_token}`)
      xhr.send(formData)
    })
  },

  /**
   * Delete an attachment
   */
  async deleteAttachment(id: string) {
    await fetchWithAuth(`/api/ia-me/context/documents/${id}`, {
      method: 'DELETE',
    })
  },
}
