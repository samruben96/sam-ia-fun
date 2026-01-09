/**
 * Supabase Edge Function: parse-document-ai
 *
 * AI-based document extraction using Claude Vision API.
 * Extracts text from PDFs, images, and documents using multimodal AI,
 * then chunks and generates embeddings for RAG retrieval.
 *
 * Key Features:
 * - Claude Vision for intelligent text extraction
 * - Native PDF support via document content type
 * - OCR built-in for scanned documents
 * - Handles complex layouts, tables, and forms
 * - Preserves document structure
 *
 * Flow:
 * 1. Receive document ID
 * 2. Download file from Supabase Storage
 * 3. Send to Claude Vision API for extraction
 * 4. Chunk extracted text
 * 5. Generate OpenAI embeddings
 * 6. Store chunks in pgvector
 * 7. Optionally callback to Express webhook
 */

import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'jsr:@supabase/supabase-js@2'

// =============================================================================
// CONFIGURATION
// =============================================================================

const CONFIG = {
  // Claude model for document extraction
  CLAUDE_MODEL: 'claude-sonnet-4-20250514',

  // Maximum file size (10MB to stay within Edge Function memory limits)
  MAX_FILE_SIZE_BYTES: 10 * 1024 * 1024,

  // Max tokens for Claude response
  MAX_TOKENS_RESPONSE: 16000,

  // Chunking configuration
  CHUNK_TARGET_SIZE: 2000,
  CHUNK_MIN_SIZE: 500,
  CHUNK_MAX_SIZE: 4000,
  CHUNK_OVERLAP: 200,

  // Embedding configuration - reduced batch size for memory efficiency
  EMBEDDING_MODEL: 'text-embedding-3-small',
  EMBEDDING_DIMENSIONS: 1536,
  EMBEDDING_BATCH_SIZE: 1, // Process ONE chunk at a time to minimize memory

  // Processing timeout (5 minutes)
  PROCESSING_TIMEOUT_MS: 300000,
}

// Chunk separators in priority order
const SEPARATORS = ['\n\n\n', '\n\n', '\n', '. ', '? ', '! ', '; ', ', ', ' ', '']

// Supported file types and their MIME mappings
const FILE_TYPE_MAP: Record<string, string> = {
  pdf: 'application/pdf',
  'application/pdf': 'application/pdf',
  png: 'image/png',
  'image/png': 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  'image/jpeg': 'image/jpeg',
  gif: 'image/gif',
  'image/gif': 'image/gif',
  webp: 'image/webp',
  'image/webp': 'image/webp',
  txt: 'text/plain',
  'text/plain': 'text/plain',
  md: 'text/markdown',
  'text/markdown': 'text/markdown',
}

// =============================================================================
// INTERFACES
// =============================================================================

interface ProcessRequest {
  documentId: string
  filePath: string
  fileType: string
  fileName?: string
  callbackUrl?: string // Optional webhook URL for completion notification
}

interface ProcessingResult {
  status: 'ready' | 'error'
  chunkCount?: number
  processingTimeMs?: number
  errorMessage?: string
}

interface ExtractionResult {
  success: boolean
  text?: string
  error?: string
  extractionMethod: 'claude-vision' | 'direct-text'
  processingTimeMs?: number
}

interface ClaudeResponse {
  content: Array<{
    type: string
    text?: string
  }>
  usage?: {
    input_tokens: number
    output_tokens: number
  }
}

// =============================================================================
// SUPABASE CLIENT
// =============================================================================

const supabaseUrl = Deno.env.get('SUPABASE_URL')!
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const anthropicApiKey = Deno.env.get('ANTHROPIC_API_KEY')
const openaiApiKey = Deno.env.get('OPENAI_API_KEY')

const supabase = createClient(supabaseUrl, supabaseServiceKey)

// =============================================================================
// MAIN HANDLER
// =============================================================================

Deno.serve(async (req: Request) => {
  // Only accept POST requests
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 })
  }

  // Verify API keys are configured
  if (!anthropicApiKey) {
    console.error('ANTHROPIC_API_KEY not configured')
    return new Response(JSON.stringify({ error: 'Server configuration error: Missing Anthropic API key' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  if (!openaiApiKey) {
    console.error('OPENAI_API_KEY not configured')
    return new Response(JSON.stringify({ error: 'Server configuration error: Missing OpenAI API key' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  try {
    const body: ProcessRequest = await req.json()
    const { documentId, filePath, fileType, fileName, callbackUrl } = body

    if (!documentId || !filePath || !fileType) {
      return new Response(
        JSON.stringify({ error: 'Missing required fields: documentId, filePath, fileType' }),
        {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }
      )
    }

    console.log(`[parse-document-ai] Starting SYNCHRONOUS processing: ${documentId} (${fileType})`)

    // Process SYNCHRONOUSLY - waitUntil doesn't reliably extend execution in Supabase
    // This ensures the function runs to completion before returning
    const result = await processDocumentWithAI(documentId, filePath, fileType, fileName, callbackUrl)

    return new Response(
      JSON.stringify({
        status: result.status,
        documentId,
        chunkCount: result.chunkCount,
        processingTimeMs: result.processingTimeMs,
        message: result.status === 'ready'
          ? `Document processed: ${result.chunkCount} chunks created`
          : result.errorMessage || 'Processing failed',
      }),
      {
        status: result.status === 'ready' ? 200 : 500,
        headers: { 'Content-Type': 'application/json' },
      }
    )
  } catch (error) {
    console.error('[parse-document-ai] Request error:', error)
    return new Response(JSON.stringify({ error: 'Invalid request body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }
})

// =============================================================================
// MAIN PROCESSING PIPELINE
// =============================================================================

async function processDocumentWithAI(
  documentId: string,
  filePath: string,
  fileType: string,
  fileName?: string,
  callbackUrl?: string
): Promise<ProcessingResult> {
  const startTime = Date.now()
  let chunkCount = 0

  try {
    // Update status to processing
    await updateDocumentStatus(documentId, 'processing')

    // Download file from Storage
    console.log(`[parse-document-ai] Downloading file: ${filePath}`)
    const { data: fileData, error: downloadError } = await supabase.storage
      .from('documents')
      .download(filePath)

    if (downloadError || !fileData) {
      throw new Error(`Failed to download file: ${downloadError?.message || 'Unknown error'}`)
    }

    let buffer: Uint8Array | null = new Uint8Array(await fileData.arrayBuffer())
    const fileSize = buffer.length
    console.log(`[parse-document-ai] Downloaded: ${fileSize} bytes`)

    // Check file size
    if (fileSize > CONFIG.MAX_FILE_SIZE_BYTES) {
      const sizeMB = (fileSize / (1024 * 1024)).toFixed(2)
      const maxMB = (CONFIG.MAX_FILE_SIZE_BYTES / (1024 * 1024)).toFixed(0)
      throw new Error(`File too large (${sizeMB}MB). Maximum: ${maxMB}MB`)
    }

    // Extract text using appropriate method
    const extraction = await extractTextWithAI(buffer, fileType, fileName)

    // MEMORY OPTIMIZATION: Clear buffer immediately after extraction
    buffer = null

    if (!extraction.success || !extraction.text) {
      throw new Error(extraction.error || 'Failed to extract text from document')
    }

    const extractionMethod = extraction.extractionMethod
    let extractedText: string | null = extraction.text
    console.log(
      `[parse-document-ai] Extracted ${extractedText.length} chars via ${extractionMethod}`
    )

    // Clean and validate extracted text
    let cleanedText: string | null = cleanTextLight(extractedText)

    // MEMORY OPTIMIZATION: Clear raw extracted text
    extractedText = null

    if (!cleanedText || cleanedText.length < 10) {
      throw new Error('Document contains no extractable text')
    }

    const textLength = cleanedText.length

    // Chunk the text
    const chunks = chunkTextRecursive(cleanedText)

    // MEMORY OPTIMIZATION: Clear cleaned text after chunking
    cleanedText = null

    if (chunks.length === 0) {
      throw new Error('Failed to create text chunks from document')
    }

    const totalChunks = chunks.length
    console.log(`[parse-document-ai] Created ${totalChunks} chunks`)

    // Delete existing chunks for this document (in case of reprocessing)
    await supabase.from('document_chunks').delete().eq('document_id', documentId)

    // MEMORY OPTIMIZATION: Process chunks one at a time and clear after each
    for (let i = 0; i < totalChunks; i++) {
      const chunk = chunks[i]
      // Clear the chunk from array to free memory
      chunks[i] = '' as string

      await processSingleChunk(documentId, chunk, i, totalChunks)
      chunkCount++

      if (chunkCount % 5 === 0 || chunkCount === totalChunks) {
        console.log(`[parse-document-ai] Processed ${chunkCount}/${totalChunks} chunks`)
      }
    }

    const processingTimeMs = Date.now() - startTime

    // Update document status to ready
    await supabase
      .from('documents')
      .update({
        status: 'ready',
        chunk_count: chunkCount,
        metadata: {
          extraction_method: extractionMethod,
          processing_time_ms: processingTimeMs,
          text_length: textLength,
        },
        updated_at: new Date().toISOString(),
      })
      .eq('id', documentId)

    console.log(
      `[parse-document-ai] Document ${documentId} completed: ${chunkCount} chunks in ${processingTimeMs}ms`
    )

    // Send callback if URL provided
    if (callbackUrl) {
      await sendCallback(callbackUrl, {
        documentId,
        status: 'ready',
        chunkCount,
        processingTimeMs,
        extractionMethod,
      })
    }

    return {
      status: 'ready',
      chunkCount,
      processingTimeMs,
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'
    const processingTimeMs = Date.now() - startTime

    console.error(`[parse-document-ai] Error processing ${documentId}:`, errorMessage)

    await updateDocumentStatus(documentId, 'error', errorMessage)

    // Send error callback if URL provided
    if (callbackUrl) {
      await sendCallback(callbackUrl, {
        documentId,
        status: 'error',
        errorMessage,
        processingTimeMs,
      })
    }

    return {
      status: 'error',
      errorMessage,
      processingTimeMs,
    }
  }
}

// =============================================================================
// TEXT EXTRACTION
// =============================================================================

async function extractTextWithAI(
  buffer: Uint8Array,
  fileType: string,
  fileName?: string
): Promise<ExtractionResult> {
  const startTime = Date.now()
  const normalizedType = fileType.toLowerCase()
  const mimeType = FILE_TYPE_MAP[normalizedType]

  // For plain text files, just decode directly
  if (normalizedType === 'txt' || normalizedType === 'text/plain' ||
      normalizedType === 'md' || normalizedType === 'text/markdown') {
    return {
      success: true,
      text: new TextDecoder().decode(buffer),
      extractionMethod: 'direct-text',
      processingTimeMs: Date.now() - startTime,
    }
  }

  // For PDFs and images, use Claude Vision
  if (!mimeType) {
    return {
      success: false,
      error: `Unsupported file type: ${fileType}`,
      extractionMethod: 'claude-vision',
    }
  }

  try {
    // Convert to base64
    const base64Content = uint8ArrayToBase64(buffer)

    // Determine content type for Claude
    const isPdf = mimeType === 'application/pdf'

    // Build Claude message content
    const content: Array<Record<string, unknown>> = []

    if (isPdf) {
      // Use Claude's native PDF support via document type
      content.push({
        type: 'document',
        source: {
          type: 'base64',
          media_type: 'application/pdf',
          data: base64Content,
        },
      })
    } else {
      // Use image type for images
      content.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: mimeType,
          data: base64Content,
        },
      })
    }

    // Add extraction prompt
    content.push({
      type: 'text',
      text: getExtractionPrompt(fileName),
    })

    // Call Claude API
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': anthropicApiKey!,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: CONFIG.CLAUDE_MODEL,
        max_tokens: CONFIG.MAX_TOKENS_RESPONSE,
        messages: [
          {
            role: 'user',
            content: content,
          },
        ],
      }),
    })

    if (!response.ok) {
      const errorText = await response.text()
      console.error('[parse-document-ai] Claude API error:', response.status, errorText)
      return {
        success: false,
        error: `Claude API error: ${response.status}`,
        extractionMethod: 'claude-vision',
      }
    }

    const data: ClaudeResponse = await response.json()

    // Extract text from response
    const textContent = data.content.find((c) => c.type === 'text')
    const extractedText = textContent?.text || ''

    if (!extractedText) {
      return {
        success: false,
        error: 'Claude returned empty response',
        extractionMethod: 'claude-vision',
      }
    }

    console.log(
      `[parse-document-ai] Claude extraction complete: ${extractedText.length} chars, ` +
        `tokens: ${data.usage?.input_tokens || 0} in / ${data.usage?.output_tokens || 0} out`
    )

    return {
      success: true,
      text: extractedText,
      extractionMethod: 'claude-vision',
      processingTimeMs: Date.now() - startTime,
    }
  } catch (error) {
    console.error('[parse-document-ai] Extraction error:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown extraction error',
      extractionMethod: 'claude-vision',
    }
  }
}

// =============================================================================
// EXTRACTION PROMPT
// =============================================================================

function getExtractionPrompt(fileName?: string): string {
  const fileContext = fileName ? `\nFilename: ${fileName}` : ''

  return `Extract ALL text content from this document.${fileContext}

IMPORTANT INSTRUCTIONS:
1. Extract the COMPLETE text content - do not summarize or skip any sections
2. Preserve the document structure (headings, paragraphs, lists, tables)
3. For tables, format them as readable text with clear column separation
4. Include all numbers, dates, names, and data exactly as they appear
5. Maintain the original order of content
6. For multi-page documents, include content from ALL pages
7. If there are forms, extract both field labels and their values
8. For scanned or handwritten text, extract as accurately as possible

OUTPUT FORMAT:
Return ONLY the extracted text content, formatted for readability.
Do not add commentary, analysis, or descriptions of the document.
Do not wrap the output in markdown code blocks.
Just provide the clean extracted text.`
}

// =============================================================================
// TEXT PROCESSING
// =============================================================================

/**
 * Light text cleaning - O(n) array pattern
 * Avoids O(n²) string concatenation that caused memory issues
 */
function cleanTextLight(text: string): string {
  const result: string[] = []
  let lastChar = ''
  let spaceCount = 0
  let newlineCount = 0

  for (let i = 0; i < text.length; i++) {
    const char = text[i]

    // Normalize \r\n and \r to \n
    if (char === '\r') {
      if (text[i + 1] === '\n') i++
      if (newlineCount < 3) {
        result.push('\n')
        newlineCount++
      }
      spaceCount = 0
      lastChar = '\n'
      continue
    }

    if (char === '\n') {
      if (newlineCount < 3) {
        result.push('\n')
        newlineCount++
      }
      spaceCount = 0
      lastChar = '\n'
      continue
    }

    if (char === ' ' || char === '\t') {
      if (spaceCount === 0 && lastChar !== '\n') {
        result.push(' ')
        spaceCount++
      }
      continue
    }

    result.push(char)
    lastChar = char
    spaceCount = 0
    newlineCount = 0
  }

  return result.join('').trim()
}

/**
 * Recursively chunk text into smaller pieces
 */
function chunkTextRecursive(
  text: string,
  chunkSize: number = CONFIG.CHUNK_TARGET_SIZE,
  overlap: number = CONFIG.CHUNK_OVERLAP
): string[] {
  if (text.length <= chunkSize) {
    return text.trim() ? [text.trim()] : []
  }

  const chunks: string[] = []
  let currentPosition = 0

  while (currentPosition < text.length) {
    let endPosition = Math.min(currentPosition + chunkSize, text.length)

    if (endPosition < text.length) {
      const chunkText = text.slice(currentPosition, endPosition + overlap)
      const breakPoint = findBestBreakPoint(chunkText, chunkSize)
      endPosition = currentPosition + breakPoint
    }

    const chunk = text.slice(currentPosition, endPosition).trim()
    if (chunk.length >= CONFIG.CHUNK_MIN_SIZE || currentPosition + chunkSize >= text.length) {
      if (chunk) {
        chunks.push(chunk)
      }
    }

    currentPosition = endPosition - overlap
    const minProgress = chunks.length > 0 ? endPosition - chunkSize : 0
    if (currentPosition <= minProgress) {
      currentPosition = endPosition
    }
    if (currentPosition <= 0 && chunks.length > 0) {
      currentPosition = endPosition
    }
  }

  return chunks
}

/**
 * Find best break point for chunking
 */
function findBestBreakPoint(text: string, targetPosition: number): number {
  const searchStart = Math.max(0, targetPosition - 200)
  const searchEnd = Math.min(text.length, targetPosition + 200)
  const searchWindow = text.slice(searchStart, searchEnd)

  for (const separator of SEPARATORS) {
    if (!separator) continue

    const relativeTarget = targetPosition - searchStart
    const beforeTarget = searchWindow.slice(0, relativeTarget)
    const lastIndex = beforeTarget.lastIndexOf(separator)

    if (lastIndex !== -1 && lastIndex >= CONFIG.CHUNK_MIN_SIZE - searchStart) {
      return searchStart + lastIndex + separator.length
    }
  }

  return targetPosition
}

// =============================================================================
// EMBEDDINGS
// =============================================================================

/**
 * Process a SINGLE chunk: generate embedding and insert into database
 * Memory-optimized: processes one chunk at a time to stay within Edge Function limits
 */
async function processSingleChunk(
  documentId: string,
  chunk: string,
  chunkIndex: number,
  totalChunks: number
): Promise<void> {
  if (!chunk || chunk.trim().length === 0) return

  // Generate embedding for single chunk
  const embedding = await generateSingleEmbedding(chunk)

  // Insert single chunk immediately
  const { error } = await supabase.from('document_chunks').insert({
    document_id: documentId,
    content: chunk,
    chunk_index: chunkIndex,
    embedding: embedding,
    metadata: {
      chunkIndex,
      totalChunks,
      charCount: chunk.length,
      extractionMethod: 'claude-vision',
    },
  })

  if (error) {
    throw new Error(`Failed to insert chunk ${chunkIndex}: ${error.message}`)
  }
}

/**
 * Generate a single embedding using OpenAI API
 * Memory-optimized: only holds one embedding in memory at a time
 */
async function generateSingleEmbedding(text: string): Promise<number[]> {
  if (!text || text.trim().length === 0) {
    throw new Error('Empty text provided for embedding')
  }

  // Truncate if too long (OpenAI limit)
  const truncatedText = text.slice(0, 30000)

  const response = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${openaiApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: CONFIG.EMBEDDING_MODEL,
      input: truncatedText,
      dimensions: CONFIG.EMBEDDING_DIMENSIONS,
    }),
  })

  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(`OpenAI API error: ${response.status} - ${errorText}`)
  }

  interface OpenAIEmbeddingResponse {
    data: Array<{ embedding: number[] }>
  }

  const data: OpenAIEmbeddingResponse = await response.json()
  return data.data[0].embedding
}

/**
 * Process a batch of chunks: generate embeddings and insert into database
 * (Kept for backwards compatibility but not used in memory-optimized flow)
 */
async function processBatch(
  documentId: string,
  chunks: string[],
  startIndex: number,
  totalChunks: number
): Promise<void> {
  if (chunks.length === 0) return

  // Generate embeddings in batch (single API call)
  const embeddings = await generateEmbeddings(chunks)

  // Prepare inserts
  const inserts = chunks.map((chunk, i) => ({
    document_id: documentId,
    content: chunk,
    chunk_index: startIndex + i,
    embedding: embeddings[i],
    metadata: {
      chunkIndex: startIndex + i,
      totalChunks,
      charCount: chunk.length,
      extractionMethod: 'claude-vision',
    },
  }))

  // Insert all chunks
  const { error } = await supabase.from('document_chunks').insert(inserts)

  if (error) {
    throw new Error(`Failed to insert document chunks: ${error.message}`)
  }
}

/**
 * Generate embeddings using OpenAI API
 */
async function generateEmbeddings(texts: string[]): Promise<number[][]> {
  if (!texts || texts.length === 0) return []

  const validTexts = texts.filter((t) => t && t.trim().length > 0)
  if (validTexts.length === 0) {
    throw new Error('No valid texts provided for embedding generation')
  }

  // Truncate texts if too long (OpenAI limit)
  const truncatedTexts = validTexts.map((t) => t.slice(0, 30000))

  try {
    const response = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${openaiApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: CONFIG.EMBEDDING_MODEL,
        input: truncatedTexts,
        dimensions: CONFIG.EMBEDDING_DIMENSIONS,
      }),
    })

    if (!response.ok) {
      const errorText = await response.text()
      throw new Error(`OpenAI API error: ${response.status} - ${errorText}`)
    }

    interface OpenAIEmbeddingResponse {
      data: Array<{ embedding: number[] }>
    }

    const data: OpenAIEmbeddingResponse = await response.json()
    return data.data.map((d) => d.embedding)
  } catch (error) {
    console.error('[parse-document-ai] OpenAI embedding error:', error)
    throw new Error(
      `Failed to generate embeddings: ${error instanceof Error ? error.message : 'Unknown error'}`
    )
  }
}

// =============================================================================
// UTILITIES
// =============================================================================

/**
 * Convert Uint8Array to base64 string
 */
function uint8ArrayToBase64(bytes: Uint8Array): string {
  // Use built-in btoa with chunking to avoid call stack size exceeded
  const CHUNK_SIZE = 32768
  let binary = ''

  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const chunk = bytes.slice(i, i + CHUNK_SIZE)
    for (let j = 0; j < chunk.length; j++) {
      binary += String.fromCharCode(chunk[j])
    }
  }

  return btoa(binary)
}

/**
 * Update document status in database
 */
async function updateDocumentStatus(
  documentId: string,
  status: 'pending' | 'processing' | 'ready' | 'error',
  errorMessage?: string
): Promise<void> {
  const { error } = await supabase
    .from('documents')
    .update({
      status,
      error_message: errorMessage || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', documentId)

  if (error) {
    console.error(`[parse-document-ai] Failed to update document status: ${error.message}`)
  }
}

/**
 * Send callback to Express webhook
 */
async function sendCallback(
  callbackUrl: string,
  data: {
    documentId: string
    status: 'ready' | 'error'
    chunkCount?: number
    processingTimeMs?: number
    extractionMethod?: string
    errorMessage?: string
  }
): Promise<void> {
  try {
    const response = await fetch(callbackUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${supabaseServiceKey}`,
      },
      body: JSON.stringify(data),
    })

    if (!response.ok) {
      console.error(`[parse-document-ai] Callback failed: ${response.status}`)
    }
  } catch (error) {
    console.error('[parse-document-ai] Callback error:', error)
  }
}
