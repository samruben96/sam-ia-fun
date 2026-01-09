/**
 * RAG (Retrieval Augmented Generation) Service
 * Handles embedding generation, semantic search, and context retrieval
 */

import OpenAI from 'openai'
import { supabase } from '../lib/supabase.js'
import { anthropic, CLAUDE_MODEL } from '../lib/anthropic.js'

// ============================================================================
// Configuration
// ============================================================================

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
})

const EMBEDDING_MODEL = 'text-embedding-3-small'
const EMBEDDING_DIMENSIONS = 1536
const DEFAULT_MATCH_COUNT = 5
const SIMILARITY_THRESHOLD = 0.7

// ============================================================================
// Types
// ============================================================================

export interface SearchResult {
  content: string
  similarity: number
  source: string
  sourceType: 'document' | 'knowledge_base' | 'chat_attachment'
  metadata?: Record<string, unknown>
}

export interface RAGContext {
  context: string
  sources: Array<{
    source: string
    sourceType: string
    similarity: number
  }>
}

export interface KnowledgeSummary {
  summary: string
  specializations: string[]
  topics: string[]
  documentCount: number
  lastUpdated: string | null
}

// ============================================================================
// Embedding Generation
// ============================================================================

/**
 * Generate embedding for text using OpenAI
 * SECURITY: Error messages are sanitized to prevent exposure of API keys and billing info
 * @throws Error if OpenAI API key is not configured or API call fails
 */
export async function generateEmbedding(text: string): Promise<number[]> {
  if (!process.env.OPENAI_API_KEY) {
    // SECURITY: Log detailed error server-side, return generic message to client
    console.error('Embedding service not configured: OPENAI_API_KEY missing')
    throw new Error('Embedding service is not available. Please contact support.')
  }

  if (!text || text.trim().length === 0) {
    throw new Error('Cannot generate embedding for empty text')
  }

  // Truncate text if too long (OpenAI has 8191 token limit for this model)
  const truncatedText = text.slice(0, 30000)

  try {
    const response = await openai.embeddings.create({
      model: EMBEDDING_MODEL,
      input: truncatedText,
      dimensions: EMBEDDING_DIMENSIONS,
    })

    return response.data[0].embedding
  } catch (error) {
    // SECURITY: Log full error server-side for debugging
    console.error('OpenAI embedding error:', error)

    if (error instanceof Error) {
      // SECURITY: Return generic messages that don't expose API key or billing details
      if (error.message.includes('401') || error.message.includes('Unauthorized')) {
        console.error('OpenAI authentication failed - check API key configuration')
        throw new Error('Embedding service authentication failed. Please contact support.')
      }
      if (error.message.includes('429')) {
        console.error('OpenAI rate limit hit')
        throw new Error('Service is temporarily busy. Please try again in a moment.')
      }
      if (error.message.includes('insufficient_quota') || error.message.includes('billing')) {
        console.error('OpenAI quota/billing issue')
        throw new Error('Embedding service is temporarily unavailable. Please try again later.')
      }
      // SECURITY: Don't include the original error message which may contain sensitive info
      throw new Error('Failed to generate embeddings. Please try again.')
    }
    throw new Error('Failed to generate embeddings. Please try again.')
  }
}

/**
 * Generate embeddings for multiple texts in batch
 * SECURITY: Error messages are sanitized to prevent exposure of API keys and billing info
 * @throws Error if OpenAI API key is not configured or API call fails
 */
export async function generateEmbeddings(texts: string[]): Promise<number[][]> {
  if (!process.env.OPENAI_API_KEY) {
    // SECURITY: Log detailed error server-side, return generic message to client
    console.error('Embedding service not configured: OPENAI_API_KEY missing')
    throw new Error('Embedding service is not available. Please contact support.')
  }

  if (!texts || texts.length === 0) {
    return []
  }

  // Filter out empty texts and truncate
  const validTexts = texts.filter((t) => t && t.trim().length > 0)
  if (validTexts.length === 0) {
    throw new Error('No valid texts provided for embedding generation')
  }

  const truncatedTexts = validTexts.map((t) => t.slice(0, 30000))

  try {
    const response = await openai.embeddings.create({
      model: EMBEDDING_MODEL,
      input: truncatedTexts,
      dimensions: EMBEDDING_DIMENSIONS,
    })

    return response.data.map((d) => d.embedding)
  } catch (error) {
    // SECURITY: Log full error server-side for debugging
    console.error('OpenAI batch embedding error:', error)

    // SECURITY: Return generic error message without exposing internal details
    throw new Error('Failed to generate embeddings. Please try again.')
  }
}

// ============================================================================
// Document Search
// ============================================================================

/**
 * Search documents for relevant context
 */
export async function searchDocuments(
  query: string,
  agentId: string,
  agencyId?: string,
  matchCount: number = DEFAULT_MATCH_COUNT,
): Promise<SearchResult[]> {
  const embedding = await generateEmbedding(query)

  const { data: chunks, error } = await supabase.rpc('match_document_chunks', {
    query_embedding: embedding,
    match_threshold: SIMILARITY_THRESHOLD,
    match_count: matchCount,
    p_agent_id: agentId,
    p_agency_id: agencyId,
  })

  if (error) {
    console.error('Error searching documents:', error)
    return []
  }

  return (chunks || []).map((chunk: {
    content: string
    similarity: number
    document_name: string
    document_id: string
  }) => ({
    content: chunk.content,
    similarity: chunk.similarity,
    source: chunk.document_name || 'Document',
    sourceType: 'document' as const,
    metadata: {
      documentId: chunk.document_id,
    },
  }))
}

/**
 * Search knowledge base for relevant context
 */
export async function searchKnowledgeBase(
  query: string,
  agentId: string,
  agencyId?: string,
  matchCount: number = DEFAULT_MATCH_COUNT,
): Promise<SearchResult[]> {
  const embedding = await generateEmbedding(query)

  const { data: entries, error } = await supabase.rpc('match_knowledge_base', {
    query_embedding: embedding,
    match_threshold: SIMILARITY_THRESHOLD,
    match_count: matchCount,
    p_agent_id: agentId,
    p_agency_id: agencyId,
  })

  if (error) {
    console.error('Error searching knowledge base:', error)
    return []
  }

  return (entries || []).map((entry: {
    content: string
    similarity: number
    source_url: string
    title: string
    id: string
  }) => ({
    content: entry.content,
    similarity: entry.similarity,
    source: entry.title || entry.source_url,
    sourceType: 'knowledge_base' as const,
    metadata: {
      id: entry.id,
      url: entry.source_url,
    },
  }))
}

// ============================================================================
// Hybrid Search (Vector + Full-Text)
// ============================================================================

/**
 * Query type detection for adjusting hybrid search weights
 */
type QueryType = 'technical' | 'conversational' | 'mixed'

/**
 * Detect query type to adjust hybrid search weights
 * Technical queries benefit more from keyword matching
 * Conversational queries benefit more from semantic similarity
 */
function detectQueryType(query: string): QueryType {
  const lowerQuery = query.toLowerCase()

  // Technical indicators: specific terms, acronyms, numbers, code patterns
  const technicalPatterns = [
    /\b[A-Z]{2,}\b/, // Acronyms
    /\b\d+\b/, // Numbers
    /\b(api|sdk|config|setup|install|error|bug|code|function|method)\b/i,
    /\b(policy|premium|deductible|coverage|limit|endorsement)\b/i, // Insurance terms
    /\b(form|certificate|id|number)\b/i,
  ]

  // Conversational indicators: questions, general inquiries
  const conversationalPatterns = [
    /^(how|what|why|when|where|who|can|should|would|could)\b/i,
    /\b(help|explain|tell me|understand|describe)\b/i,
    /\?$/,
  ]

  const technicalScore = technicalPatterns.filter((p) => p.test(query)).length
  const conversationalScore = conversationalPatterns.filter((p) =>
    p.test(lowerQuery),
  ).length

  if (technicalScore > conversationalScore + 1) {
    return 'technical'
  } else if (conversationalScore > technicalScore + 1) {
    return 'conversational'
  }
  return 'mixed'
}

/**
 * Get optimal weights for hybrid search based on query type
 */
function getHybridWeights(queryType: QueryType): {
  vectorWeight: number
  textWeight: number
} {
  switch (queryType) {
    case 'technical':
      // More weight on keyword matching for technical queries
      return { vectorWeight: 0.5, textWeight: 0.5 }
    case 'conversational':
      // More weight on semantic similarity for conversational queries
      return { vectorWeight: 0.8, textWeight: 0.2 }
    case 'mixed':
    default:
      // Balanced approach
      return { vectorWeight: 0.6, textWeight: 0.4 }
  }
}

/**
 * Hybrid search combining vector similarity and full-text search
 * Uses RRF (Reciprocal Rank Fusion) for result combination
 */
export async function hybridSearchDocuments(
  query: string,
  agentId: string,
  agencyId?: string,
  matchCount: number = DEFAULT_MATCH_COUNT,
): Promise<SearchResult[]> {
  // Detect query type and get appropriate weights
  const queryType = detectQueryType(query)
  const { vectorWeight, textWeight } = getHybridWeights(queryType)

  // Generate embedding for vector search
  const embedding = await generateEmbedding(query)
  const embeddingString = `[${embedding.join(',')}]`

  // Call hybrid search RPC function
  const { data, error } = await supabase.rpc('hybrid_search_document_chunks', {
    query_text: query,
    query_embedding: embeddingString,
    match_count: matchCount,
    p_agent_id: agentId,
    p_agency_id: agencyId || null,
    vector_weight: vectorWeight,
    text_weight: textWeight,
  })

  if (error) {
    console.warn(
      `Hybrid search failed (query type: ${queryType}), falling back to vector search:`,
      error.message,
    )
    // Fallback to standard vector search
    return searchDocuments(query, agentId, agencyId, matchCount)
  }

  if (!data || data.length === 0) {
    return []
  }

  return data.map(
    (row: {
      content: string
      combined_score: number
      document_name: string
      document_id: string
      vector_rank?: number
      text_rank?: number
    }) => ({
      content: row.content,
      similarity: row.combined_score,
      source: row.document_name || 'Document',
      sourceType: 'document' as const,
      metadata: {
        documentId: row.document_id,
        searchType: 'hybrid',
        queryType,
        vectorRank: row.vector_rank,
        textRank: row.text_rank,
      },
    }),
  )
}

/**
 * Search chat attachments for a specific conversation using vector similarity
 * Uses the match_chat_attachments RPC function for proper similarity scoring
 */
export async function searchChatAttachments(
  query: string,
  conversationId: string,
  matchCount: number = 3,
): Promise<SearchResult[]> {
  const embedding = await generateEmbedding(query)

  // Format embedding as PostgreSQL vector string for RPC
  const embeddingString = `[${embedding.join(',')}]`

  // Use the dedicated RPC function for chat attachments
  const { data, error } = await supabase.rpc('match_chat_attachments', {
    query_embedding: embeddingString,
    p_conversation_id: conversationId,
    match_threshold: 0.6,
    match_count: matchCount,
  })

  if (error || !data) {
    console.warn('Chat attachment RPC failed, using fallback:', error?.message)
    return searchChatAttachmentsFallback(conversationId, matchCount)
  }

  return data.map(
    (row: {
      content: string
      similarity: number
      document_name: string
      document_id: string
    }) => ({
      content: row.content,
      similarity: row.similarity,
      source: row.document_name || 'Attachment',
      sourceType: 'chat_attachment' as const,
      metadata: { documentId: row.document_id },
    }),
  )
}

/**
 * Fallback search for chat attachments when RPC is unavailable
 * Returns all chunks from conversation documents without similarity scoring
 */
async function searchChatAttachmentsFallback(
  conversationId: string,
  matchCount: number,
): Promise<SearchResult[]> {
  // Get documents linked to this conversation via metadata
  const { data: docs, error: docsError } = await supabase
    .from('documents')
    .select('id')
    .eq('status', 'ready')
    .contains('metadata', { conversation_id: conversationId })

  if (docsError || !docs || docs.length === 0) {
    return []
  }

  const documentIds = docs.map((d) => d.id)

  // Fetch chunks from these documents
  const { data: chunks, error } = await supabase
    .from('document_chunks')
    .select(
      `
      id,
      content,
      document_id,
      documents!inner (name)
    `,
    )
    .in('document_id', documentIds)
    .limit(matchCount)

  if (error || !chunks) {
    console.error('Error in chat attachments fallback:', error)
    return []
  }

  // Type assertion for Supabase join result
  type ChunkWithDocument = {
    id: string
    content: string
    document_id: string
    documents: { name: string } | { name: string }[] | null
  }

  return (chunks as ChunkWithDocument[]).map((chunk) => {
    const docName = Array.isArray(chunk.documents)
      ? chunk.documents[0]?.name
      : chunk.documents?.name

    return {
      content: chunk.content,
      similarity: 0.7, // Default similarity for fallback (lower than RPC results)
      source: docName || 'Attachment',
      sourceType: 'chat_attachment' as const,
      metadata: { documentId: chunk.document_id },
    }
  })
}

// ============================================================================
// Combined RAG Context Retrieval
// ============================================================================

/**
 * Get combined RAG context from documents and knowledge base
 * Legacy function for backward compatibility
 */
export async function getRAGContext(
  query: string,
  agentId: string,
  agencyId?: string,
): Promise<string> {
  const result = await getRelevantContext(query, agentId, undefined)
  return result.context
}

/**
 * Get relevant context with full source tracking
 * Primary function for RAG retrieval
 *
 * @param query - The user's query to find relevant context for
 * @param agentId - The agent ID to scope the search
 * @param conversationId - Optional conversation ID to include chat attachments
 * @param options - Additional options for the search
 */
export async function getRelevantContext(
  query: string,
  agentId: string,
  conversationId?: string,
  options: {
    maxResults?: number
    includeDocuments?: boolean
    includeKnowledgeBase?: boolean
    includeAttachments?: boolean
    useHybridSearch?: boolean
  } = {},
): Promise<RAGContext> {
  const {
    maxResults = 7,
    includeDocuments = true,
    includeKnowledgeBase = true,
    includeAttachments = true,
    useHybridSearch = true, // Default to hybrid search for better results
  } = options

  // Get agent's agency ID
  const { data: agent } = await supabase
    .from('agents')
    .select('agency_id')
    .eq('id', agentId)
    .single()

  const agencyId = agent?.agency_id || undefined

  // Run searches in parallel
  const searchPromises: Promise<SearchResult[]>[] = []

  if (includeDocuments) {
    // Use hybrid search by default for documents (combines vector + keyword)
    if (useHybridSearch) {
      searchPromises.push(
        hybridSearchDocuments(query, agentId, agencyId, maxResults),
      )
    } else {
      searchPromises.push(searchDocuments(query, agentId, agencyId, maxResults))
    }
  }

  if (includeKnowledgeBase) {
    searchPromises.push(
      searchKnowledgeBase(query, agentId, agencyId, maxResults),
    )
  }

  if (includeAttachments && conversationId) {
    searchPromises.push(searchChatAttachments(query, conversationId, 3))
  }

  const results = await Promise.all(searchPromises)

  // Flatten and sort by similarity
  const allResults = results
    .flat()
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, maxResults)

  if (allResults.length === 0) {
    return {
      context: '',
      sources: [],
    }
  }

  // Format context with source attribution
  const contextParts = allResults.map((r, i) => {
    const sourceLabel = getSourceLabel(r.sourceType)
    return `[${i + 1}] ${sourceLabel}: ${r.source}\n${r.content}`
  })

  return {
    context: contextParts.join('\n\n---\n\n'),
    sources: allResults.map((r) => ({
      source: r.source,
      sourceType: r.sourceType,
      similarity: r.similarity,
    })),
  }
}

/**
 * Get human-readable label for source type
 */
function getSourceLabel(sourceType: string): string {
  switch (sourceType) {
    case 'document':
      return 'Document'
    case 'knowledge_base':
      return 'Knowledge Base'
    case 'chat_attachment':
      return 'Chat Attachment'
    default:
      return 'Source'
  }
}

// ============================================================================
// Knowledge Base Summary Generation
// ============================================================================

/**
 * Generate an AI summary of an agent's knowledge base
 */
export async function generateKnowledgeSummary(
  agentId: string,
): Promise<KnowledgeSummary> {
  // Get agent info
  const { data: agent } = await supabase
    .from('agents')
    .select('name, agency_id, specialties')
    .eq('id', agentId)
    .single()

  if (!agent) {
    throw new Error('Agent not found')
  }

  // Get document summaries
  const { data: documents } = await supabase
    .from('documents')
    .select('id, name, created_at, chunk_count')
    .eq('agent_id', agentId)
    .eq('status', 'ready')
    .order('created_at', { ascending: false })

  // Get knowledge base entries
  const { data: kbEntries } = await supabase
    .from('knowledge_base')
    .select('id, title, source_url, created_at')
    .eq('agent_id', agentId)
    .order('created_at', { ascending: false })

  const totalDocuments = (documents?.length || 0) + (kbEntries?.length || 0)

  if (totalDocuments === 0) {
    return {
      summary: 'No knowledge base content has been added yet.',
      specializations: agent.specialties || [],
      topics: [],
      documentCount: 0,
      lastUpdated: null,
    }
  }

  // Get sample content for summarization
  const sampleContent: string[] = []

  // Get first few chunks from documents
  if (documents && documents.length > 0) {
    for (const doc of documents.slice(0, 3)) {
      const { data: chunks } = await supabase
        .from('document_chunks')
        .select('content')
        .eq('document_id', doc.id)
        .order('chunk_index', { ascending: true })
        .limit(2)

      if (chunks) {
        sampleContent.push(`Document: ${doc.name}\n${chunks.map(c => c.content).join('\n')}`)
      }
    }
  }

  // Get KB entry content
  if (kbEntries && kbEntries.length > 0) {
    for (const entry of kbEntries.slice(0, 3)) {
      const { data: kb } = await supabase
        .from('knowledge_base')
        .select('content')
        .eq('id', entry.id)
        .single()

      if (kb?.content) {
        sampleContent.push(`Website: ${entry.title || entry.source_url}\n${kb.content.slice(0, 2000)}`)
      }
    }
  }

  // Generate summary using Claude
  const summaryPrompt = `You are analyzing the knowledge base content for an insurance agent named "${agent.name}".

Here are samples from their knowledge base:

${sampleContent.join('\n\n---\n\n')}

Based on this content, provide a brief summary of:
1. What this agent's knowledge base covers
2. Their apparent specializations or focus areas
3. Key topics they seem to handle

Format your response as JSON with these fields:
- summary: A 2-3 sentence summary of their knowledge base
- specializations: An array of 3-5 specialization areas
- topics: An array of 5-10 key topics covered

Return ONLY valid JSON, no markdown or other formatting.`

  try {
    const response = await anthropic.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: 500,
      messages: [{ role: 'user', content: summaryPrompt }],
    })

    const content = response.content[0]
    if (content.type !== 'text') {
      throw new Error('Unexpected response format')
    }

    // Parse JSON response
    const parsed = JSON.parse(content.text)

    // Find latest update date
    const allDates = [
      ...(documents?.map(d => d.created_at) || []),
      ...(kbEntries?.map(k => k.created_at) || []),
    ].filter(Boolean)

    const lastUpdated = allDates.length > 0
      ? allDates.sort().reverse()[0]
      : null

    return {
      summary: parsed.summary || 'Knowledge base summary not available.',
      specializations: parsed.specializations || agent.specialties || [],
      topics: parsed.topics || [],
      documentCount: totalDocuments,
      lastUpdated,
    }
  } catch (error) {
    console.error('Error generating knowledge summary:', error)

    // Return basic summary without AI
    return {
      summary: `This agent has ${totalDocuments} items in their knowledge base including documents and web content.`,
      specializations: agent.specialties || [],
      topics: [],
      documentCount: totalDocuments,
      lastUpdated: null,
    }
  }
}

// ============================================================================
// Text Chunking
// ============================================================================

/**
 * Chunk text for embedding
 * Uses simple sliding window approach
 * For more advanced chunking, see documents.ts
 */
export function chunkText(
  text: string,
  chunkSize: number = 1000,
  overlap: number = 200,
): string[] {
  const chunks: string[] = []
  let start = 0

  while (start < text.length) {
    const end = Math.min(start + chunkSize, text.length)
    const chunk = text.slice(start, end).trim()

    if (chunk) {
      chunks.push(chunk)
    }

    start = end - overlap

    if (start >= text.length - overlap) {
      break
    }
  }

  return chunks
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Check if embedding generation is available
 */
export function isEmbeddingAvailable(): boolean {
  return !!process.env.OPENAI_API_KEY
}

/**
 * Get embedding configuration
 */
export function getEmbeddingConfig() {
  return {
    model: EMBEDDING_MODEL,
    dimensions: EMBEDDING_DIMENSIONS,
    similarityThreshold: SIMILARITY_THRESHOLD,
  }
}
