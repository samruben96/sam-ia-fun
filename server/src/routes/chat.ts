/**
 * Chat routes - AI conversation endpoints
 * Handles streaming chat with Claude, conversation management, and attachments
 */

import { Router, Response } from 'express'
import multer from 'multer'
import { authMiddleware, requireAgent, optionalAuth } from '../middleware/auth.js'
import {
  validate,
  chatMessageSchema,
  conversationIdParamSchema,
  paginationSchema,
  conversationListQuerySchema,
} from '../lib/validation.js'
import { asyncHandler, ApiError } from '../lib/errors.js'
import type { AuthenticatedRequest, OptionalAuthRequest } from '../types/api.js'
import { supabase } from '../lib/supabase.js'
import {
  createConversation,
  getConversation,
  listConversations,
  deleteConversation,
  saveMessage,
  getConversationMessages,
  getConversationWithMessages,
  updateConversationTitle,
  getAgent,
  type MessageRecord,
} from '../services/chat.js'
import {
  streamChatResponse,
  generateConversationTitle,
  truncateHistory,
  type ChatMessage,
  type StreamChunk,
} from '../services/ai.js'
import {
  createDocument,
  processDocument,
  deleteDocument,
  verifyDocumentOwnership,
} from '../services/documents.js'

const router = Router()

// ============================================================================
// POST /api/ia-me/chat/message
// ============================================================================

/**
 * POST /api/ia-me/chat/message
 * Send a message and receive streaming response via SSE
 *
 * Body:
 * - message: string (required) - The user's message
 * - conversationId: string (optional) - Existing conversation ID, creates new if not provided
 * - context: { chatType, agentId?, agencyId? } (optional) - Context for the chat
 *
 * Response: Server-Sent Events stream with chunks:
 * - { type: 'start', conversationId }
 * - { type: 'content', content: '...' }
 * - { type: 'done', conversationId, messageId, usage }
 * - { type: 'error', error: '...' }
 */
router.post(
  '/message',
  optionalAuth,
  validate({ body: chatMessageSchema }),
  asyncHandler(async (req: OptionalAuthRequest, res: Response) => {
    const { message, conversationId: existingConversationId, context } = req.body
    const user = req.user

    // SECURITY: Only accept agentId from authenticated users
    // This prevents unauthenticated requests from specifying arbitrary agentIds
    // which could lead to agent impersonation attacks
    if (!user?.agentId) {
      throw ApiError.unauthorized('Authentication required to send messages')
    }
    const agentId = user.agentId

    // Verify agent exists
    const agent = await getAgent(agentId)
    if (!agent) {
      throw ApiError.notFound('Agent')
    }

    // Set SSE headers immediately
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    res.setHeader('X-Accel-Buffering', 'no') // Disable nginx buffering

    // Flush headers
    res.flushHeaders()

    try {
      // Get or create conversation
      let conversationId = existingConversationId
      let isNewConversation = false

      if (!conversationId) {
        // Create new conversation
        const conversation = await createConversation({
          agentId,
          type: context?.chatType || 'agent',
          channel: 'text',
        })
        conversationId = conversation.id
        isNewConversation = true
      } else {
        // Verify conversation exists and belongs to agent
        const conversation = await getConversation(conversationId)
        if (!conversation) {
          sendSSEError(res, 'Conversation not found')
          return
        }
        if (conversation.agent_id !== agentId) {
          sendSSEError(res, 'You do not have access to this conversation')
          return
        }
      }

      // Save user message to database
      const userMessage = await saveMessage({
        conversationId,
        role: 'user',
        content: message,
      })

      // Get conversation history for context
      const historyMessages = await getConversationMessages(conversationId)

      // Convert to ChatMessage format and truncate if needed
      const chatMessages: ChatMessage[] = truncateHistory(
        historyMessages
          .filter((m) => m.role !== 'system')
          .map((m) => ({
            role: m.role as 'user' | 'assistant',
            content: m.content,
          })),
      )

      // Collect full response for saving
      let fullResponse = ''
      let usage = { inputTokens: 0, outputTokens: 0 }
      let ragSources: Array<{ source: string; sourceType: string; similarity: number }> = []

      // Stream response from Claude
      for await (const chunk of streamChatResponse({
        agentId,
        conversationId,
        messages: chatMessages,
        userMessage: message,
      })) {
        // Send SSE event
        sendSSEChunk(res, chunk)

        // Capture RAG sources from start event
        if (chunk.type === 'start' && chunk.sources) {
          ragSources = chunk.sources
        }

        // Collect response content
        if (chunk.type === 'content' && chunk.content) {
          fullResponse += chunk.content
        }

        // Capture usage stats and sources from done event
        if (chunk.type === 'done') {
          if (chunk.usage) {
            usage = chunk.usage
          }
          if (chunk.sources) {
            ragSources = chunk.sources
          }
        }

        // Handle errors
        if (chunk.type === 'error') {
          // Error already sent, just return
          res.end()
          return
        }
      }

      // Save assistant response to database with RAG source metadata
      const assistantMessage = await saveMessage({
        conversationId,
        role: 'assistant',
        content: fullResponse,
        tokensUsed: usage.outputTokens,
        metadata: {
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          ragSources: ragSources.length > 0 ? ragSources : undefined,
        },
      })

      // Generate and save title for new conversations
      if (isNewConversation && fullResponse) {
        // Fire and forget - don't block response
        generateConversationTitle(message)
          .then((title) => updateConversationTitle(conversationId!, title))
          .catch((err) => console.error('Error generating conversation title:', err))
      }

      // Send final done event with message ID and sources
      sendSSEChunk(res, {
        type: 'done',
        conversationId,
        messageId: assistantMessage.id,
        usage,
        sources: ragSources.length > 0 ? ragSources : undefined,
      })

      res.end()
    } catch (error) {
      console.error('Error in chat message:', error)
      sendSSEError(res, 'An error occurred while processing your message')
    }
  }),
)

// ============================================================================
// GET /api/ia-me/chat/conversations
// ============================================================================

/**
 * GET /api/ia-me/chat/conversations
 * List conversations for the authenticated agent
 *
 * Query:
 * - agentId: string (optional, defaults to authenticated user's agentId)
 * - page: number (default: 1)
 * - limit: number (default: 20, max: 100)
 *
 * Response:
 * {
 *   data: [{ id, title, type, lastMessage, messageCount, createdAt, updatedAt }],
 *   pagination: { page, limit, total, hasMore }
 * }
 */
router.get(
  '/conversations',
  authMiddleware,
  validate({ query: conversationListQuerySchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { page, limit, agentId: queryAgentId } = req.query as unknown as {
      page: number
      limit: number
      agentId?: string
    }

    // Use query agentId or fall back to authenticated user's agentId
    const agentId = queryAgentId || req.user.agentId

    if (!agentId) {
      throw ApiError.badRequest('Agent ID is required')
    }

    // Verify user has access to this agent's conversations
    // For now, only allow accessing own agent's conversations
    if (agentId !== req.user.agentId) {
      throw ApiError.forbidden('You can only access your own conversations')
    }

    const { conversations, total } = await listConversations({
      agentId,
      page,
      limit,
    })

    res.json({
      data: conversations.map((conv) => ({
        id: conv.id,
        title: conv.title,
        type: conv.type,
        channel: conv.channel,
        lastMessage: conv.last_message,
        messageCount: conv.message_count,
        createdAt: conv.created_at,
        updatedAt: conv.updated_at,
      })),
      pagination: {
        page,
        limit,
        total,
        hasMore: page * limit < total,
      },
    })
  }),
)

// ============================================================================
// GET /api/ia-me/chat/conversations/:id
// ============================================================================

/**
 * GET /api/ia-me/chat/conversations/:id
 * Get a conversation with all messages
 *
 * Params:
 * - id: UUID of the conversation
 *
 * Response:
 * {
 *   conversation: { id, title, type, channel, createdAt, updatedAt },
 *   messages: [{ id, role, content, createdAt }]
 * }
 */
router.get(
  '/conversations/:id',
  authMiddleware,
  validate({ params: conversationIdParamSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params
    const agentId = req.user.agentId

    if (!agentId) {
      throw ApiError.badRequest('Agent ID is required')
    }

    const { conversation, messages } = await getConversationWithMessages(id, agentId)

    res.json({
      conversation: {
        id: conversation.id,
        title: conversation.title,
        type: conversation.type,
        channel: conversation.channel,
        startedAt: conversation.started_at,
        createdAt: conversation.created_at,
        updatedAt: conversation.updated_at,
      },
      messages: messages.map((msg) => ({
        id: msg.id,
        role: msg.role,
        content: msg.content,
        metadata: msg.metadata,
        createdAt: msg.created_at,
      })),
    })
  }),
)

// ============================================================================
// DELETE /api/ia-me/chat/conversations/:id
// ============================================================================

/**
 * DELETE /api/ia-me/chat/conversations/:id
 * Delete (archive) a conversation and all its messages
 *
 * Params:
 * - id: UUID of the conversation
 *
 * Response:
 * { success: true, deleted: true }
 */
router.delete(
  '/conversations/:id',
  authMiddleware,
  validate({ params: conversationIdParamSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params
    const agentId = req.user.agentId

    if (!agentId) {
      throw ApiError.badRequest('Agent ID is required')
    }

    await deleteConversation(id, agentId)

    res.json({
      success: true,
      deleted: true,
    })
  }),
)

// ============================================================================
// Chat Attachments
// ============================================================================

// Multer configuration for chat attachments
const ALLOWED_ATTACHMENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
  'image/png',
  'image/jpeg',
  'image/gif',
]

const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024 // 5MB

const attachmentStorage = multer.memoryStorage()
const attachmentUpload = multer({
  storage: attachmentStorage,
  limits: { fileSize: MAX_ATTACHMENT_SIZE },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_ATTACHMENT_TYPES.includes(file.mimetype)) {
      cb(null, true)
    } else {
      cb(new Error(`File type ${file.mimetype} is not supported`))
    }
  },
})

/**
 * POST /api/ia-me/chat/conversations/:id/attachments
 * Upload a file attachment to a conversation
 *
 * The attachment will be processed for RAG and included in future queries
 */
router.post(
  '/conversations/:id/attachments',
  authMiddleware,
  validate({ params: conversationIdParamSchema }),
  attachmentUpload.single('file'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id: conversationId } = req.params
    const agentId = req.user.agentId

    if (!agentId) {
      throw ApiError.badRequest('Agent ID is required')
    }

    // Verify conversation exists and belongs to agent
    const conversation = await getConversation(conversationId)
    if (!conversation) {
      throw ApiError.notFound('Conversation')
    }
    if (conversation.agent_id !== agentId) {
      throw ApiError.forbidden('You do not have access to this conversation')
    }

    if (!req.file) {
      throw ApiError.badRequest('No file provided')
    }

    const file = req.file
    const displayName = (req.body.name as string) || file.originalname

    // Determine file type
    const fileType = getFileTypeFromMimeChat(file.mimetype)

    // Check if it's an image (images are stored but not processed for RAG)
    const isImage = file.mimetype.startsWith('image/')

    // Upload to storage
    const storagePath = `agents/${agentId}/attachments/${conversationId}/${Date.now()}-${file.originalname}`
    const { error: uploadError } = await supabase.storage
      .from('documents')
      .upload(storagePath, file.buffer, {
        contentType: file.mimetype,
        upsert: false,
      })

    if (uploadError) {
      console.error('Storage upload error:', uploadError)
      throw ApiError.internal('Failed to upload attachment')
    }

    // Create document record with conversation reference
    const doc = await createDocument({
      agentId,
      name: displayName,
      filePath: storagePath,
      fileType,
      fileSize: file.size,
      metadata: {
        conversation_id: conversationId,
        originalName: file.originalname,
        mimeType: file.mimetype,
        isAttachment: true,
        isImage,
      },
    })

    // Process for RAG if not an image
    if (!isImage) {
      processDocument(doc.id, file.buffer, fileType).catch((error) => {
        console.error(`Error processing attachment ${doc.id}:`, error)
      })
    } else {
      // Mark images as ready immediately (no processing needed)
      await supabase
        .from('documents')
        .update({ status: 'ready' })
        .eq('id', doc.id)
    }

    res.status(201).json({
      id: doc.id,
      name: doc.name,
      type: fileType,
      size: file.size,
      isImage,
      status: isImage ? 'ready' : 'pending',
      conversationId,
      createdAt: doc.created_at,
    })
  }),
)

/**
 * GET /api/ia-me/chat/conversations/:id/attachments
 * List all attachments for a conversation
 */
router.get(
  '/conversations/:id/attachments',
  authMiddleware,
  validate({ params: conversationIdParamSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id: conversationId } = req.params
    const agentId = req.user.agentId

    if (!agentId) {
      throw ApiError.badRequest('Agent ID is required')
    }

    // Verify conversation exists and belongs to agent
    const conversation = await getConversation(conversationId)
    if (!conversation) {
      throw ApiError.notFound('Conversation')
    }
    if (conversation.agent_id !== agentId) {
      throw ApiError.forbidden('You do not have access to this conversation')
    }

    // Get attachments for this conversation
    const { data: attachments, error } = await supabase
      .from('documents')
      .select('id, name, file_type, file_size, status, created_at, metadata')
      .contains('metadata', { conversation_id: conversationId })
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Error fetching attachments:', error)
      throw ApiError.internal('Failed to fetch attachments')
    }

    res.json({
      data: (attachments || []).map((att) => {
        const metadata = att.metadata as { isImage?: boolean; mimeType?: string }
        return {
          id: att.id,
          name: att.name,
          type: att.file_type,
          size: att.file_size,
          status: att.status,
          isImage: metadata?.isImage || false,
          mimeType: metadata?.mimeType,
          createdAt: att.created_at,
        }
      }),
    })
  }),
)

/**
 * DELETE /api/ia-me/chat/conversations/:conversationId/attachments/:attachmentId
 * Delete a specific attachment from a conversation
 */
router.delete(
  '/conversations/:conversationId/attachments/:attachmentId',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { conversationId, attachmentId } = req.params
    const agentId = req.user.agentId
    const agencyId = req.user.agencyId

    if (!agentId) {
      throw ApiError.badRequest('Agent ID is required')
    }

    // Verify conversation belongs to agent
    const conversation = await getConversation(conversationId)
    if (!conversation || conversation.agent_id !== agentId) {
      throw ApiError.notFound('Conversation')
    }

    // Verify attachment exists and belongs to this conversation
    const doc = await verifyDocumentOwnership(attachmentId, agentId, agencyId)
    if (!doc) {
      throw ApiError.notFound('Attachment')
    }

    const metadata = doc.metadata as { conversation_id?: string }
    if (metadata?.conversation_id !== conversationId) {
      throw ApiError.notFound('Attachment')
    }

    // Delete from storage
    if (doc.file_path) {
      await supabase.storage.from('documents').remove([doc.file_path])
    }

    // Delete from database
    await deleteDocument(attachmentId)

    res.json({
      success: true,
      deleted: true,
    })
  }),
)

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Send an SSE chunk to the client
 */
function sendSSEChunk(res: Response, chunk: StreamChunk): void {
  res.write(`data: ${JSON.stringify(chunk)}\n\n`)
}

/**
 * Send an SSE error and end the stream
 */
function sendSSEError(res: Response, errorMessage: string): void {
  sendSSEChunk(res, { type: 'error', error: errorMessage })
  res.end()
}

/**
 * Get file type from MIME type for chat attachments
 */
function getFileTypeFromMimeChat(mimeType: string): string {
  switch (mimeType) {
    case 'application/pdf':
      return 'pdf'
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return 'docx'
    case 'text/plain':
      return 'txt'
    case 'text/markdown':
      return 'md'
    case 'image/png':
      return 'png'
    case 'image/jpeg':
      return 'jpeg'
    case 'image/gif':
      return 'gif'
    default:
      return 'unknown'
  }
}

export default router
