/**
 * Chat service - Business logic for chat operations
 * Handles conversation management, message storage, and context building
 */

import { supabase } from '../lib/supabase.js'
import { ApiError } from '../lib/errors.js'
import { getRelevantContext, type RAGContext } from './rag.js'
import { wrapCustomInstructions } from '../lib/security.js'

// ============================================================================
// Types
// ============================================================================

export interface ConversationRecord {
  id: string
  agent_id: string | null
  visitor_id: string | null
  type: 'client' | 'agent' | 'agency'
  channel: 'text' | 'voice'
  title: string | null
  metadata: Record<string, unknown>
  started_at: string
  ended_at: string | null
  created_at: string
  updated_at: string
  is_archived: boolean
}

export interface MessageRecord {
  id: string
  conversation_id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  metadata: Record<string, unknown>
  tokens_used: number | null
  created_at: string
}

export interface AgentRecord {
  id: string
  agency_id: string | null
  user_id: string | null
  name: string
  email: string
  phone: string | null
  bio: string | null
  avatar_url: string | null
  custom_instructions: string | null
  specialties: string[] | null
  licenses: unknown[]
  is_active: boolean
  settings: Record<string, unknown>
  created_at: string
  updated_at: string
}

export interface AgencyRecord {
  id: string
  name: string
  slug: string
  logo_url: string | null
  primary_color: string | null
  custom_instructions: string | null
  website_url: string | null
  phone: string | null
  email: string | null
  settings: Record<string, unknown>
  subscription_tier: string | null
  created_at: string
  updated_at: string
}

export interface ConversationWithLastMessage extends ConversationRecord {
  last_message: string | null
  message_count: number
}

export interface ChatContextLayers {
  basePrompt: string
  agencyContext: string | null
  agentContext: string | null
  ragContext: string | null
  ragSources: RAGContext['sources']
}

// ============================================================================
// Conversation Operations
// ============================================================================

/**
 * Create a new conversation
 */
export async function createConversation(params: {
  agentId: string
  type?: 'client' | 'agent' | 'agency'
  channel?: 'text' | 'voice'
  title?: string
  visitorId?: string
}): Promise<ConversationRecord> {
  const { agentId, type = 'agent', channel = 'text', title, visitorId } = params

  const { data, error } = await supabase
    .from('conversations')
    .insert({
      agent_id: agentId,
      visitor_id: visitorId || null,
      type,
      channel,
      title: title || null,
      started_at: new Date().toISOString(),
    })
    .select()
    .single()

  if (error) {
    console.error('Error creating conversation:', error)
    throw ApiError.internal('Failed to create conversation')
  }

  return data as ConversationRecord
}

/**
 * Get a conversation by ID
 */
export async function getConversation(conversationId: string): Promise<ConversationRecord | null> {
  const { data, error } = await supabase
    .from('conversations')
    .select('*')
    .eq('id', conversationId)
    .single()

  if (error) {
    if (error.code === 'PGRST116') {
      return null
    }
    console.error('Error fetching conversation:', error)
    throw ApiError.internal('Failed to fetch conversation')
  }

  return data as ConversationRecord
}

/**
 * Update conversation title
 */
export async function updateConversationTitle(
  conversationId: string,
  title: string,
): Promise<void> {
  const { error } = await supabase
    .from('conversations')
    .update({ title, updated_at: new Date().toISOString() })
    .eq('id', conversationId)

  if (error) {
    console.error('Error updating conversation title:', error)
    // Non-critical, don't throw
  }
}

/**
 * List conversations for an agent with pagination
 */
export async function listConversations(params: {
  agentId: string
  page?: number
  limit?: number
}): Promise<{
  conversations: ConversationWithLastMessage[]
  total: number
}> {
  const { agentId, page = 1, limit = 20 } = params
  const offset = (page - 1) * limit

  // Get total count
  const { count, error: countError } = await supabase
    .from('conversations')
    .select('*', { count: 'exact', head: true })
    .eq('agent_id', agentId)
    .eq('is_archived', false)

  if (countError) {
    console.error('Error counting conversations:', countError)
    throw ApiError.internal('Failed to count conversations')
  }

  // Get conversations with last message using a subquery approach
  const { data: conversations, error } = await supabase
    .from('conversations')
    .select(`
      *,
      messages (
        content,
        created_at
      )
    `)
    .eq('agent_id', agentId)
    .eq('is_archived', false)
    .order('updated_at', { ascending: false })
    .range(offset, offset + limit - 1)

  if (error) {
    console.error('Error listing conversations:', error)
    throw ApiError.internal('Failed to list conversations')
  }

  // Transform to include last message and count
  const transformedConversations: ConversationWithLastMessage[] = (conversations || []).map(
    (conv: ConversationRecord & { messages: Array<{ content: string; created_at: string }> }) => {
      const messages = conv.messages || []
      const sortedMessages = messages.sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      )
      const lastMessage = sortedMessages[0]?.content || null

      return {
        ...conv,
        messages: undefined,
        last_message: lastMessage ? lastMessage.slice(0, 100) : null,
        message_count: messages.length,
      } as ConversationWithLastMessage
    },
  )

  return {
    conversations: transformedConversations,
    total: count || 0,
  }
}

/**
 * Delete (archive) a conversation
 */
export async function deleteConversation(
  conversationId: string,
  agentId: string,
): Promise<boolean> {
  // First verify ownership
  const conversation = await getConversation(conversationId)

  if (!conversation) {
    throw ApiError.notFound('Conversation')
  }

  if (conversation.agent_id !== agentId) {
    throw ApiError.forbidden('You do not own this conversation')
  }

  // Soft delete by archiving
  const { error } = await supabase
    .from('conversations')
    .update({ is_archived: true, updated_at: new Date().toISOString() })
    .eq('id', conversationId)

  if (error) {
    console.error('Error archiving conversation:', error)
    throw ApiError.internal('Failed to delete conversation')
  }

  return true
}

// ============================================================================
// Message Operations
// ============================================================================

/**
 * Save a message to a conversation
 */
export async function saveMessage(params: {
  conversationId: string
  role: 'user' | 'assistant' | 'system'
  content: string
  metadata?: Record<string, unknown>
  tokensUsed?: number
}): Promise<MessageRecord> {
  const { conversationId, role, content, metadata = {}, tokensUsed } = params

  const { data, error } = await supabase
    .from('messages')
    .insert({
      conversation_id: conversationId,
      role,
      content,
      metadata,
      tokens_used: tokensUsed || null,
    })
    .select()
    .single()

  if (error) {
    console.error('Error saving message:', error)
    throw ApiError.internal('Failed to save message')
  }

  // Update conversation's updated_at timestamp
  await supabase
    .from('conversations')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', conversationId)

  return data as MessageRecord
}

/**
 * Get all messages for a conversation
 */
export async function getConversationMessages(
  conversationId: string,
): Promise<MessageRecord[]> {
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true })

  if (error) {
    console.error('Error fetching messages:', error)
    throw ApiError.internal('Failed to fetch messages')
  }

  return (data || []) as MessageRecord[]
}

/**
 * Get conversation with all messages
 */
export async function getConversationWithMessages(
  conversationId: string,
  agentId: string,
): Promise<{
  conversation: ConversationRecord
  messages: MessageRecord[]
}> {
  const conversation = await getConversation(conversationId)

  if (!conversation) {
    throw ApiError.notFound('Conversation')
  }

  if (conversation.agent_id !== agentId) {
    throw ApiError.forbidden('You do not own this conversation')
  }

  const messages = await getConversationMessages(conversationId)

  return { conversation, messages }
}

// ============================================================================
// Context Building
// ============================================================================

/**
 * Get agent record by ID
 */
export async function getAgent(agentId: string): Promise<AgentRecord | null> {
  const { data, error } = await supabase
    .from('agents')
    .select('*')
    .eq('id', agentId)
    .single()

  if (error) {
    if (error.code === 'PGRST116') {
      return null
    }
    console.error('Error fetching agent:', error)
    throw ApiError.internal('Failed to fetch agent')
  }

  return data as AgentRecord
}

/**
 * Get agency record by ID
 */
export async function getAgency(agencyId: string): Promise<AgencyRecord | null> {
  const { data, error } = await supabase
    .from('agencies')
    .select('*')
    .eq('id', agencyId)
    .single()

  if (error) {
    if (error.code === 'PGRST116') {
      return null
    }
    console.error('Error fetching agency:', error)
    throw ApiError.internal('Failed to fetch agency')
  }

  return data as AgencyRecord
}

/**
 * Get chat context records for an agent
 */
export async function getChatContexts(
  agentId: string,
  agencyId?: string,
): Promise<Array<{ context_type: string; content: string }>> {
  const { data, error } = await supabase
    .from('chat_contexts')
    .select('context_type, content')
    .eq('is_active', true)
    .or(`agent_id.eq.${agentId}${agencyId ? `,agency_id.eq.${agencyId}` : ''}`)

  if (error) {
    console.error('Error fetching chat contexts:', error)
    return []
  }

  return data || []
}

/**
 * Build complete context layers for a chat session
 *
 * @param agentId - The agent ID to build context for
 * @param userMessage - The user's message to find relevant context for
 * @param conversationId - Optional conversation ID to include chat attachments in RAG
 */
export async function buildContextLayers(
  agentId: string,
  userMessage: string,
  conversationId?: string,
): Promise<ChatContextLayers> {
  // Get agent and agency info
  const agent = await getAgent(agentId)

  if (!agent) {
    throw ApiError.notFound('Agent')
  }

  let agency: AgencyRecord | null = null
  if (agent.agency_id) {
    agency = await getAgency(agent.agency_id)
  }

  // Build base prompt
  const basePrompt = buildBasePrompt(agent, agency)

  // Build agency context
  const agencyContext = agency ? buildAgencyContext(agency) : null

  // Build agent context
  const agentContext = buildAgentContext(agent)

  // Get RAG context for the user's message (includes documents, knowledge base, and chat attachments)
  let ragContext: string | null = null
  let ragSources: RAGContext['sources'] = []

  try {
    const ragResult = await getRelevantContext(
      userMessage,
      agentId,
      conversationId, // Pass conversationId to include chat attachments
      {
        maxResults: 7,
        includeDocuments: true,
        includeKnowledgeBase: true,
        includeAttachments: !!conversationId, // Only search attachments if we have a conversation
      },
    )
    ragContext = ragResult.context || null
    ragSources = ragResult.sources
  } catch (error) {
    console.error('Error getting RAG context:', error)
    // Non-critical, continue without RAG
  }

  return {
    basePrompt,
    agencyContext,
    agentContext,
    ragContext,
    ragSources,
  }
}

/**
 * Build the base system prompt
 */
function buildBasePrompt(agent: AgentRecord, agency: AgencyRecord | null): string {
  const agentName = agent.name || 'the agent'
  const agencyName = agency?.name || 'an insurance agency'

  return `You are an AI assistant for IA Near Me, a platform connecting insurance seekers with local independent insurance agents.

You are currently assisting ${agentName} from ${agencyName}. Your role is to help the agent with their insurance practice, including:

- Answering questions about insurance products and coverage
- Providing sales strategies and best practices
- Helping with customer service scenarios
- Offering guidance on compliance and regulations
- Assisting with administrative tasks

## Core Guidelines

1. **Be Professional**: Maintain a professional, helpful tone appropriate for the insurance industry.

2. **Be Accurate**: Only provide information you are confident about. If unsure, say so and suggest verifying with authoritative sources.

3. **Never Fabricate**: Do not make up policy details, coverage amounts, carrier information, or any specific insurance data.

4. **Reference Documents**: When relevant information exists in the provided context, reference it and cite the source.

5. **Stay In Scope**: Focus on insurance-related topics and professional assistance. Politely redirect off-topic requests.

6. **Protect Privacy**: Never ask for or suggest sharing sensitive personal information like Social Security numbers, full credit card numbers, or account passwords.

7. **Compliance Awareness**: Be aware that insurance is a regulated industry. Remind users to verify information with their state's insurance department or appropriate regulatory body when discussing compliance matters.`
}

/**
 * Build agency-specific context
 */
function buildAgencyContext(agency: AgencyRecord): string {
  const parts: string[] = []

  parts.push(`## Agency Information

**Agency Name**: ${agency.name}`)

  if (agency.website_url) {
    parts.push(`**Website**: ${agency.website_url}`)
  }

  if (agency.phone) {
    parts.push(`**Phone**: ${agency.phone}`)
  }

  if (agency.email) {
    parts.push(`**Email**: ${agency.email}`)
  }

  // Wrap custom instructions with isolation markers to prevent prompt injection
  if (agency.custom_instructions) {
    const wrappedInstructions = wrapCustomInstructions(agency.custom_instructions, 'agency')
    parts.push(`\n## Agency Guidelines${wrappedInstructions}`)
  }

  return parts.join('\n')
}

/**
 * Build agent-specific context
 */
function buildAgentContext(agent: AgentRecord): string {
  const parts: string[] = []

  parts.push(`## Agent Information

**Name**: ${agent.name}`)

  if (agent.email) {
    parts.push(`**Email**: ${agent.email}`)
  }

  if (agent.phone) {
    parts.push(`**Phone**: ${agent.phone}`)
  }

  if (agent.bio) {
    parts.push(`**Bio**: ${agent.bio}`)
  }

  if (agent.specialties && agent.specialties.length > 0) {
    parts.push(`**Specialties**: ${agent.specialties.join(', ')}`)
  }

  // Wrap custom instructions with isolation markers to prevent prompt injection
  if (agent.custom_instructions) {
    const wrappedInstructions = wrapCustomInstructions(agent.custom_instructions, 'agent')
    parts.push(`\n## Agent Custom Instructions${wrappedInstructions}`)
  }

  return parts.join('\n')
}

/**
 * Combine all context layers into final system prompt
 */
export function combineContextLayers(layers: ChatContextLayers): string {
  const parts: string[] = [layers.basePrompt]

  if (layers.agencyContext) {
    parts.push(layers.agencyContext)
  }

  if (layers.agentContext) {
    parts.push(layers.agentContext)
  }

  if (layers.ragContext) {
    parts.push(`## Relevant Knowledge Base Context

The following information from documents and knowledge base may be relevant to this conversation:

${layers.ragContext}

Use this context to inform your responses when applicable. Cite sources when referencing specific information.`)
  }

  return parts.join('\n\n---\n\n')
}

/**
 * Generate a title for a conversation based on the first message
 */
export function generateTitleFromMessage(message: string): string {
  // Extract first sentence or first 50 chars
  const firstSentence = message.split(/[.!?]/)[0]
  const title = firstSentence.slice(0, 50)

  // Clean up and add ellipsis if truncated
  if (title.length < firstSentence.length || title.length < message.length) {
    return title.trim() + '...'
  }

  return title.trim()
}
