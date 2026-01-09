/**
 * AI service - Claude integration for chat functionality
 * Handles streaming responses, system prompt building, and title generation
 */

import Anthropic from '@anthropic-ai/sdk'
import { anthropic, CLAUDE_MODEL, MAX_TOKENS } from '../lib/anthropic.js'
import {
  buildContextLayers,
  combineContextLayers,
  type ChatContextLayers,
} from './chat.js'

// ============================================================================
// Types
// ============================================================================

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface StreamChunk {
  type: 'start' | 'content' | 'done' | 'error'
  content?: string
  conversationId?: string
  messageId?: string
  error?: string
  usage?: {
    inputTokens: number
    outputTokens: number
  }
  /** RAG sources used to generate the response */
  sources?: Array<{
    source: string
    sourceType: string
    similarity: number
  }>
}

export interface StreamOptions {
  agentId: string
  conversationId: string
  messages: ChatMessage[]
  userMessage: string
}

// ============================================================================
// System Prompt Building
// ============================================================================

/**
 * Build complete system prompt for an agent chat session
 * Combines base prompt, agency context, agent context, and RAG context
 *
 * @param agentId - The agent ID to build context for
 * @param userMessage - The user's message to find relevant context for
 * @param conversationId - Optional conversation ID to include chat attachments in RAG
 * @returns The combined system prompt and RAG sources used
 */
export async function buildSystemPrompt(
  agentId: string,
  userMessage: string,
  conversationId?: string,
): Promise<{
  prompt: string
  sources: Array<{ source: string; sourceType: string; similarity: number }>
}> {
  const layers = await buildContextLayers(agentId, userMessage, conversationId)
  return {
    prompt: combineContextLayers(layers),
    sources: layers.ragSources,
  }
}

/**
 * Build a simple system prompt without RAG (for quick operations like title generation)
 */
export function buildSimpleSystemPrompt(agentName: string, agencyName: string): string {
  return `You are an AI assistant for IA Near Me, helping ${agentName} from ${agencyName} with their insurance practice.

Be helpful, professional, and concise. Provide accurate information based on the context provided.
If you don't know something, say so. Never make up policy details or coverage information.`
}

// ============================================================================
// Streaming Chat Response
// ============================================================================

/**
 * Stream a chat response from Claude
 * Yields StreamChunk objects for SSE transmission
 *
 * The stream includes RAG sources in the 'start' event, allowing the client
 * to display which documents were referenced in the response.
 */
export async function* streamChatResponse(
  options: StreamOptions,
): AsyncGenerator<StreamChunk> {
  const { agentId, conversationId, messages, userMessage } = options

  try {
    // Build system prompt with full context (including RAG from documents, knowledge base, and chat attachments)
    const { prompt: systemPrompt, sources: ragSources } = await buildSystemPrompt(
      agentId,
      userMessage,
      conversationId, // Pass conversationId to include chat attachments in RAG search
    )

    // Emit start event with sources
    yield {
      type: 'start',
      conversationId,
      sources: ragSources.length > 0 ? ragSources : undefined,
    }

    // Create streaming request
    const stream = anthropic.messages.stream({
      model: CLAUDE_MODEL,
      max_tokens: MAX_TOKENS,
      system: systemPrompt,
      messages: messages.map((msg) => ({
        role: msg.role,
        content: msg.content,
      })),
    })

    // Stream content chunks - use array pattern for O(n) instead of O(n²) string concatenation
    const contentParts: string[] = []

    for await (const event of stream) {
      if (
        event.type === 'content_block_delta' &&
        event.delta.type === 'text_delta'
      ) {
        const text = event.delta.text
        contentParts.push(text)
        yield {
          type: 'content',
          content: text,
        }
      }
    }

    // Join once at end for O(n) memory usage
    const fullContent = contentParts.join('')

    // Get final message for usage stats
    const finalMessage = await stream.finalMessage()

    // Emit done event with usage and sources
    yield {
      type: 'done',
      conversationId,
      usage: {
        inputTokens: finalMessage.usage.input_tokens,
        outputTokens: finalMessage.usage.output_tokens,
      },
      sources: ragSources.length > 0 ? ragSources : undefined,
    }
  } catch (error) {
    console.error('Error streaming chat response:', error)

    // Handle specific Anthropic errors
    if (error instanceof Anthropic.APIError) {
      yield {
        type: 'error',
        error: getClaudeErrorMessage(error),
      }
    } else {
      yield {
        type: 'error',
        error: 'An unexpected error occurred while generating response',
      }
    }
  }
}

/**
 * Get user-friendly error message from Anthropic API error
 */
function getClaudeErrorMessage(error: InstanceType<typeof Anthropic.APIError>): string {
  switch (error.status) {
    case 400:
      return 'Invalid request. Please try rephrasing your message.'
    case 401:
      return 'Authentication error. Please contact support.'
    case 403:
      return 'Access denied. Please contact support.'
    case 404:
      return 'AI service not found. Please try again later.'
    case 429:
      return 'Too many requests. Please wait a moment and try again.'
    case 500:
    case 502:
    case 503:
      return 'AI service is temporarily unavailable. Please try again later.'
    default:
      return 'An error occurred with the AI service. Please try again.'
  }
}

// ============================================================================
// Non-Streaming Operations
// ============================================================================

/**
 * Generate a single response (non-streaming)
 * Useful for operations that need complete response before proceeding
 */
export async function generateResponse(
  messages: ChatMessage[],
  systemPrompt: string,
): Promise<{ content: string; usage: { inputTokens: number; outputTokens: number } }> {
  const response = await anthropic.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: MAX_TOKENS,
    system: systemPrompt,
    messages: messages.map((msg) => ({
      role: msg.role,
      content: msg.content,
    })),
  })

  const content = response.content[0]
  const text = content.type === 'text' ? content.text : ''

  return {
    content: text,
    usage: {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    },
  }
}

/**
 * Generate a title for a conversation based on the first message
 * Uses a lightweight prompt to keep costs low
 */
export async function generateConversationTitle(firstMessage: string): Promise<string> {
  try {
    const response = await anthropic.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: 50,
      messages: [
        {
          role: 'user',
          content: `Generate a short, descriptive title (max 6 words) for a conversation that starts with this message:

"${firstMessage.slice(0, 500)}"

Return ONLY the title, nothing else. No quotes, no punctuation at the end unless it's part of the title.`,
        },
      ],
    })

    const content = response.content[0]
    if (content.type === 'text') {
      // Clean up the title
      return content.text
        .trim()
        .replace(/^["']|["']$/g, '') // Remove surrounding quotes
        .replace(/\.+$/, '') // Remove trailing periods
        .slice(0, 100) // Ensure max length
    }

    return 'New Conversation'
  } catch (error) {
    console.error('Error generating conversation title:', error)
    // Fall back to extracting from message
    return extractTitleFromMessage(firstMessage)
  }
}

/**
 * Extract a simple title from the message content
 * Used as fallback when AI title generation fails
 */
function extractTitleFromMessage(message: string): string {
  // Get first sentence or first 50 characters
  const firstSentence = message.split(/[.!?]/)[0] || message
  const title = firstSentence.slice(0, 50).trim()

  // Add ellipsis if truncated
  if (title.length < message.length && !title.endsWith('...')) {
    return title + '...'
  }

  return title || 'New Conversation'
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Estimate token count for a string (rough approximation)
 * Claude uses ~4 characters per token on average for English text
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

/**
 * Truncate conversation history to fit within token limits
 * Keeps most recent messages while respecting max context
 */
export function truncateHistory(
  messages: ChatMessage[],
  maxTokens: number = 100000, // Claude's context window is larger, but we limit for cost
): ChatMessage[] {
  let totalTokens = 0
  const truncated: ChatMessage[] = []

  // Process from newest to oldest
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    const tokens = estimateTokens(msg.content)

    if (totalTokens + tokens > maxTokens) {
      break
    }

    totalTokens += tokens
    truncated.unshift(msg)
  }

  return truncated
}
