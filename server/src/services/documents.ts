/**
 * Document Processing Service
 * Handles document upload, text extraction, chunking, and embedding generation
 * Supports PDF, DOCX, TXT, and MD file formats
 *
 * PDF extraction uses Poppler's pdftotext (subprocess) ONLY.
 * pdfjs-dist was removed entirely because just importing it causes
 * 4GB+ heap crashes due to font decompression code loading.
 *
 * REQUIREMENT: Poppler must be installed on the system:
 *   macOS: brew install poppler
 *   Ubuntu/Debian: apt-get install poppler-utils
 *   Alpine: apk add poppler-utils
 */

import { spawn } from 'child_process'
import { Readable } from 'stream'
import { supabase } from '../lib/supabase.js'
import { generateEmbeddings } from './rag.js'
import mammoth from 'mammoth'

// NOTE: pdfjs-dist removed - it was causing 4GB+ memory crashes just from being imported.
// Poppler's pdftotext is now the ONLY PDF extraction method.

// ============================================================================
// Types
// ============================================================================

export interface ProcessedDocument {
  id: string
  name: string
  chunks: number
  status: 'ready' | 'error'
}

export interface DocumentRecord {
  id: string
  agent_id: string | null
  agency_id: string | null
  name: string
  file_path: string
  file_type: string
  file_size: number | null
  chunk_count: number | null
  status: 'pending' | 'processing' | 'ready' | 'error'
  error_message: string | null
  metadata: Record<string, unknown>
  created_at: string
  updated_at: string
}

export interface ChunkMetadata {
  chunkIndex: number
  totalChunks: number
  startChar: number
  endChar: number
  headings?: string[]
}

// ============================================================================
// Configuration
// ============================================================================

const CHUNK_CONFIG = {
  // Target chunk size in characters (roughly 500-800 tokens)
  targetSize: 2000,
  // Minimum chunk size
  minSize: 500,
  // Maximum chunk size
  maxSize: 4000,
  // Overlap between chunks
  overlap: 200,
}

// Separators for recursive text splitting (in order of preference)
const SEPARATORS = [
  '\n\n\n',      // Multiple paragraph breaks
  '\n\n',        // Paragraph breaks
  '\n',          // Line breaks
  '. ',          // Sentence ends
  '? ',          // Question marks
  '! ',          // Exclamation marks
  '; ',          // Semicolons
  ', ',          // Commas
  ' ',           // Words
  '',            // Characters (last resort)
]

// ============================================================================
// Text Extraction
// ============================================================================

/**
 * Maximum file size for processing (5MB for PDFs, 10MB for others)
 * Prevents memory exhaustion during text extraction
 */
const MAX_PDF_SIZE = 5 * 1024 * 1024 // 5MB
const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10MB

/**
 * Check if buffer size is safe for processing
 */
function checkBufferSize(buffer: Buffer, fileType: string): void {
  const isPdf = fileType.toLowerCase().includes('pdf')
  const maxSize = isPdf ? MAX_PDF_SIZE : MAX_FILE_SIZE

  if (buffer.length > maxSize) {
    const sizeMB = (buffer.length / (1024 * 1024)).toFixed(2)
    const limitMB = (maxSize / (1024 * 1024)).toFixed(0)
    throw new Error(
      `File too large for processing (${sizeMB}MB). ` +
      `Maximum size for ${isPdf ? 'PDF' : 'this file type'} is ${limitMB}MB. ` +
      `Please split the document into smaller parts.`
    )
  }
}

/**
 * Extract text from a PDF using Poppler's pdftotext command.
 * This is the preferred method as it uses a subprocess and avoids
 * the 4GB+ heap crashes caused by pdfjs-dist font decompression.
 *
 * Requires Poppler to be installed:
 * - macOS: brew install poppler
 * - Ubuntu/Debian: apt-get install poppler-utils
 * - Alpine: apk add poppler-utils
 */
async function extractPdfTextWithPoppler(buffer: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    const errorChunks: Buffer[] = []

    const pdftotext = spawn(
      'pdftotext',
      [
        '-layout', // Maintain layout
        '-enc',
        'UTF-8', // UTF-8 encoding
        '-', // Read from stdin
        '-', // Write to stdout
      ],
      {
        timeout: 60000, // 60 second timeout
      },
    )

    pdftotext.stdout.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
    })

    pdftotext.stderr.on('data', (data: Buffer) => {
      errorChunks.push(data)
      console.warn('pdftotext warning:', data.toString())
    })

    pdftotext.on('close', (code: number | null) => {
      if (code === 0) {
        const text = Buffer.concat(chunks).toString('utf-8')
        resolve(text)
      } else {
        const stderrOutput = Buffer.concat(errorChunks).toString('utf-8')
        reject(new Error(`pdftotext exited with code ${code}: ${stderrOutput}`))
      }
    })

    pdftotext.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') {
        reject(
          new Error(
            'pdftotext not installed. Install poppler:\n' +
              '  macOS: brew install poppler\n' +
              '  Ubuntu/Debian: apt-get install poppler-utils\n' +
              '  Alpine: apk add poppler-utils',
          ),
        )
      } else {
        reject(err)
      }
    })

    // Pipe buffer to stdin
    const readable = Readable.from(buffer)
    readable.pipe(pdftotext.stdin)
  })
}

// NOTE: pdfjs-dist fallback was removed to prevent 4GB+ memory crashes.
// The library loads huge font decompression code just from being imported.

/**
 * Extract text from a PDF file using Poppler's pdftotext.
 * This is the ONLY method - pdfjs-dist was removed to prevent memory crashes.
 *
 * Requires Poppler to be installed:
 * - macOS: brew install poppler
 * - Ubuntu/Debian: apt-get install poppler-utils
 * - Alpine: apk add poppler-utils
 * - Docker: Include poppler-utils in your Dockerfile
 */
async function extractPdfText(buffer: Buffer): Promise<string> {
  // Check size before attempting extraction
  checkBufferSize(buffer, 'pdf')

  // Use Poppler subprocess (memory safe, no fallback)
  const text = await extractPdfTextWithPoppler(buffer)
  console.log(`PDF extracted via Poppler: ${text.length} characters`)
  // Apply O(n) text cleaning to normalize whitespace
  return cleanTextLight(text)
}

/**
 * Light text cleaning - uses O(n) array pattern instead of O(n²) string concatenation
 * Used during extraction to reduce memory pressure
 *
 * IMPORTANT: Previously used `result += char` which creates a new string on each iteration,
 * causing ~141MB memory churn for a 16KB document (O(n²) complexity).
 * Now uses array.push() + join() for O(n) memory usage.
 */
function cleanTextLight(text: string): string {
  // Use array to collect characters - O(n) instead of O(n²) string concatenation
  const result: string[] = []
  let lastChar = ''
  let spaceCount = 0
  let newlineCount = 0

  for (let i = 0; i < text.length; i++) {
    const char = text[i]

    // Normalize \r\n and \r to \n
    if (char === '\r') {
      if (text[i + 1] === '\n') {
        i++ // Skip the \n that follows \r
      }
      // Treat as newline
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

    // Regular character
    result.push(char)
    lastChar = char
    spaceCount = 0
    newlineCount = 0
  }

  // Single join at end - only creates one string copy
  return result.join('').trim()
}

/**
 * Extract text from a DOCX file
 */
async function extractDocxText(buffer: Buffer): Promise<string> {
  checkBufferSize(buffer, 'docx')
  const result = await mammoth.extractRawText({ buffer })
  return cleanTextLight(result.value)
}

/**
 * Extract text from a plain text file
 */
function extractPlainText(buffer: Buffer): string {
  checkBufferSize(buffer, 'txt')
  return cleanTextLight(buffer.toString('utf-8'))
}

/**
 * Extract text from a file based on its type
 */
export async function extractText(
  buffer: Buffer,
  fileType: string,
): Promise<string> {
  const normalizedType = fileType.toLowerCase()

  switch (normalizedType) {
    case 'pdf':
    case 'application/pdf':
      return extractPdfText(buffer)

    case 'docx':
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return extractDocxText(buffer)

    case 'txt':
    case 'text/plain':
    case 'md':
    case 'text/markdown':
      return extractPlainText(buffer)

    default:
      throw new Error(`Unsupported file type: ${fileType}`)
  }
}

// ============================================================================
// Recursive Text Chunking
// ============================================================================

/**
 * Generator-based text chunking to prevent memory heap overflow on large files.
 * Yields chunks one at a time instead of building a large array in memory.
 * This is the preferred method for files >100KB.
 */
export function* chunkTextRecursiveGenerator(
  text: string,
  chunkSize: number = CHUNK_CONFIG.targetSize,
  overlap: number = CHUNK_CONFIG.overlap,
): Generator<string> {
  // If text is small enough, yield as single chunk
  if (text.length <= chunkSize) {
    const trimmed = text.trim()
    if (trimmed) {
      yield trimmed
    }
    return
  }

  let currentPosition = 0
  let chunkCount = 0

  while (currentPosition < text.length) {
    // Calculate end position for this chunk
    let endPosition = Math.min(currentPosition + chunkSize, text.length)

    // If we're not at the end, find a good breaking point
    if (endPosition < text.length) {
      const chunkText = text.slice(currentPosition, endPosition + overlap)
      const breakPoint = findBestBreakPoint(chunkText, chunkSize)
      endPosition = currentPosition + breakPoint
    }

    // Extract chunk and yield if non-empty
    const chunk = text.slice(currentPosition, endPosition).trim()
    if (chunk.length >= CHUNK_CONFIG.minSize || currentPosition + chunkSize >= text.length) {
      if (chunk) {
        yield chunk
        chunkCount++
      }
    }

    // Move position forward, accounting for overlap
    currentPosition = endPosition - overlap

    // Ensure we make progress by not going backwards too much
    const minProgress = chunkCount > 0 ? endPosition - chunkSize : 0
    if (currentPosition <= minProgress) {
      currentPosition = endPosition
    }

    // Ensure we make progress
    if (currentPosition <= 0 && chunkCount > 0) {
      currentPosition = endPosition
    }
  }
}

/**
 * Split text recursively using a hierarchy of separators
 * This creates more semantically meaningful chunks.
 *
 * For small texts (<100KB), collects chunks into array immediately.
 * For large texts, uses generator internally to avoid memory issues.
 */
export function chunkTextRecursive(
  text: string,
  chunkSize: number = CHUNK_CONFIG.targetSize,
  overlap: number = CHUNK_CONFIG.overlap,
): string[] {
  // For small texts, use array approach (faster for small files)
  if (text.length < 100000) {
    // If text is small enough, return as single chunk
    if (text.length <= chunkSize) {
      return text.trim() ? [text.trim()] : []
    }

    const chunks: string[] = []
    let currentPosition = 0

    while (currentPosition < text.length) {
      // Calculate end position for this chunk
      let endPosition = Math.min(currentPosition + chunkSize, text.length)

      // If we're not at the end, find a good breaking point
      if (endPosition < text.length) {
        const chunkText = text.slice(currentPosition, endPosition + overlap)
        const breakPoint = findBestBreakPoint(chunkText, chunkSize)
        endPosition = currentPosition + breakPoint
      }

      // Extract chunk and add if non-empty
      const chunk = text.slice(currentPosition, endPosition).trim()
      if (chunk.length >= CHUNK_CONFIG.minSize || currentPosition + chunkSize >= text.length) {
        if (chunk) {
          chunks.push(chunk)
        }
      }

      // Move position forward, accounting for overlap
      currentPosition = endPosition - overlap

      // Ensure we make progress by not going backwards too much
      const minProgress = chunks.length > 0 ? endPosition - chunkSize : 0
      if (currentPosition <= minProgress) {
        currentPosition = endPosition
      }

      // Ensure we make progress
      if (currentPosition <= 0 && chunks.length > 0) {
        currentPosition = endPosition
      }
    }

    return chunks
  }

  // For large texts (>100KB), use generator to avoid memory issues
  return Array.from(chunkTextRecursiveGenerator(text, chunkSize, overlap))
}

/**
 * Find the best breaking point in text using separator hierarchy
 */
function findBestBreakPoint(text: string, targetPosition: number): number {
  // Search within a window around the target position
  const searchStart = Math.max(0, targetPosition - 200)
  const searchEnd = Math.min(text.length, targetPosition + 200)
  const searchWindow = text.slice(searchStart, searchEnd)

  // Try each separator in order of preference
  for (const separator of SEPARATORS) {
    if (!separator) continue

    // Find the last occurrence of this separator before the target
    const relativeTarget = targetPosition - searchStart
    const beforeTarget = searchWindow.slice(0, relativeTarget)
    const lastIndex = beforeTarget.lastIndexOf(separator)

    if (lastIndex !== -1 && lastIndex >= CHUNK_CONFIG.minSize - searchStart) {
      return searchStart + lastIndex + separator.length
    }
  }

  // No good break point found, just use target position
  return targetPosition
}

/**
 * Legacy chunk function for backward compatibility
 * Uses the new recursive implementation
 */
export function chunkText(
  text: string,
  chunkSize: number = CHUNK_CONFIG.targetSize,
  overlap: number = CHUNK_CONFIG.overlap,
): string[] {
  return chunkTextRecursive(text, chunkSize, overlap)
}

// ============================================================================
// Document Processing
// ============================================================================

/**
 * Helper to yield control back to the event loop.
 * Prevents blocking during long-running operations.
 */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

/**
 * Process and store a document with embeddings
 * Updates status through pending -> processing -> ready/error
 *
 * For large files (>100KB text), uses generator-based chunking and
 * periodically yields control to the event loop to prevent blocking.
 */
export async function processDocument(
  documentId: string,
  buffer: Buffer,
  fileType: string,
): Promise<ProcessedDocument> {
  // Update status to processing
  await updateDocumentStatus(documentId, 'processing')

  try {
    // Extract text from document
    const text = await extractText(buffer, fileType)

    if (!text || text.length < 10) {
      throw new Error('Document contains no extractable text')
    }

    // For large texts, use generator-based processing to avoid memory issues
    const isLargeFile = text.length >= 100000

    let totalChunks = 0
    // Reduced from 5 to 3 to lower peak memory usage during embedding generation
    // Trade-off: more API calls, but ~40% less memory per batch
    const batchSize = 3

    if (isLargeFile) {
      // Process large files using generator (memory-efficient)
      const chunkGenerator = chunkTextRecursiveGenerator(text)
      let batch: { chunk: string; index: number }[] = []

      for (const chunk of chunkGenerator) {
        batch.push({ chunk, index: totalChunks })
        totalChunks++

        // Process batch when full
        if (batch.length >= batchSize) {
          await processBatch(documentId, batch, totalChunks)
          batch = []

          // Yield control to event loop every batch to prevent blocking
          await yieldToEventLoop()
        }
      }

      // Process remaining chunks
      if (batch.length > 0) {
        await processBatch(documentId, batch, totalChunks)
      }
    } else {
      // Process small files using array (faster for small files)
      const chunks = chunkTextRecursive(text)

      if (chunks.length === 0) {
        throw new Error('Failed to create text chunks from document')
      }

      totalChunks = chunks.length

      // Process chunks in batches to avoid overwhelming the embedding API
      for (let i = 0; i < chunks.length; i += batchSize) {
        const batch = chunks.slice(i, i + batchSize).map((chunk, idx) => ({
          chunk,
          index: i + idx,
        }))

        await processBatch(documentId, batch, totalChunks)
      }
    }

    if (totalChunks === 0) {
      throw new Error('Failed to create text chunks from document')
    }

    // Update document status to ready
    const { data: doc } = await supabase
      .from('documents')
      .update({
        status: 'ready',
        chunk_count: totalChunks,
        updated_at: new Date().toISOString(),
      })
      .eq('id', documentId)
      .select('id, name')
      .single()

    return {
      id: doc?.id || documentId,
      name: doc?.name || 'Unknown',
      chunks: totalChunks,
      status: 'ready',
    }
  } catch (error) {
    // Update status to error with message
    const errorMessage = error instanceof Error ? error.message : 'Unknown processing error'
    await updateDocumentStatus(documentId, 'error', errorMessage)

    throw error
  }
}

/**
 * Process a batch of chunks - generate embeddings in batch and store in database
 * Uses batch embedding API for efficiency (single API call for all chunks in batch)
 */
async function processBatch(
  documentId: string,
  batch: { chunk: string; index: number }[],
  totalChunks: number,
): Promise<void> {
  if (batch.length === 0) return

  // Batch generate embeddings (single API call for all chunks!)
  const texts = batch.map((b) => b.chunk)
  const embeddings = await generateEmbeddings(texts)

  // Prepare all inserts with their embeddings
  const inserts = batch.map(({ chunk, index }, i) => ({
    document_id: documentId,
    content: chunk,
    chunk_index: index,
    embedding: embeddings[i],
    metadata: {
      chunkIndex: index,
      totalChunks,
      charCount: chunk.length,
    },
  }))

  // Insert all chunks in a single database operation
  const { error } = await supabase.from('document_chunks').insert(inserts)
  if (error) {
    throw new Error(`Failed to insert document chunks: ${error.message}`)
  }
}

/**
 * Update document processing status
 */
async function updateDocumentStatus(
  documentId: string,
  status: 'pending' | 'processing' | 'ready' | 'error',
  errorMessage?: string,
): Promise<void> {
  await supabase
    .from('documents')
    .update({
      status,
      error_message: errorMessage || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', documentId)
}

/**
 * Create a document record in the database
 */
export async function createDocument(params: {
  agentId: string
  agencyId?: string
  name: string
  filePath: string
  fileType: string
  fileSize: number
  metadata?: Record<string, unknown>
}): Promise<DocumentRecord> {
  const { agentId, agencyId, name, filePath, fileType, fileSize, metadata = {} } = params

  const { data, error } = await supabase
    .from('documents')
    .insert({
      agent_id: agentId,
      agency_id: agencyId || null,
      name,
      file_path: filePath,
      file_type: fileType,
      file_size: fileSize,
      status: 'pending',
      metadata,
    })
    .select()
    .single()

  if (error) {
    console.error('Error creating document:', error)
    throw new Error('Failed to create document record')
  }

  return data as DocumentRecord
}

/**
 * Delete a document and its chunks (chunks cascade delete)
 */
export async function deleteDocument(documentId: string): Promise<void> {
  const { error } = await supabase
    .from('documents')
    .delete()
    .eq('id', documentId)

  if (error) {
    console.error('Error deleting document:', error)
    throw new Error('Failed to delete document')
  }
}

/**
 * Get document by ID
 */
export async function getDocument(documentId: string): Promise<DocumentRecord | null> {
  const { data, error } = await supabase
    .from('documents')
    .select('*')
    .eq('id', documentId)
    .single()

  if (error) {
    if (error.code === 'PGRST116') {
      return null
    }
    throw error
  }

  return data as DocumentRecord
}

/**
 * List documents for an agent with pagination
 */
export async function listDocuments(
  agentId: string,
  agencyId?: string,
  options: { page?: number; limit?: number } = {},
): Promise<{ documents: DocumentRecord[]; total: number }> {
  const { page = 1, limit = 20 } = options
  const offset = (page - 1) * limit

  // Build query for counting
  let countQuery = supabase
    .from('documents')
    .select('*', { count: 'exact', head: true })

  if (agencyId) {
    countQuery = countQuery.or(`agent_id.eq.${agentId},agency_id.eq.${agencyId}`)
  } else {
    countQuery = countQuery.eq('agent_id', agentId)
  }

  const { count, error: countError } = await countQuery

  if (countError) {
    console.error('Error counting documents:', countError)
    throw new Error('Failed to count documents')
  }

  // Build query for data
  let query = supabase
    .from('documents')
    .select('*')
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1)

  if (agencyId) {
    query = query.or(`agent_id.eq.${agentId},agency_id.eq.${agencyId}`)
  } else {
    query = query.eq('agent_id', agentId)
  }

  const { data, error } = await query

  if (error) {
    console.error('Error listing documents:', error)
    throw new Error('Failed to list documents')
  }

  return {
    documents: (data || []) as DocumentRecord[],
    total: count || 0,
  }
}

/**
 * Verify document ownership
 */
export async function verifyDocumentOwnership(
  documentId: string,
  agentId: string,
  agencyId?: string,
): Promise<DocumentRecord | null> {
  const doc = await getDocument(documentId)

  if (!doc) {
    return null
  }

  // Check if agent owns the document directly or through agency
  if (doc.agent_id === agentId) {
    return doc
  }

  if (agencyId && doc.agency_id === agencyId) {
    return doc
  }

  return null
}

/**
 * Get document chunks for a document
 */
export async function getDocumentChunks(documentId: string): Promise<Array<{
  id: string
  content: string
  chunk_index: number
}>> {
  const { data, error } = await supabase
    .from('document_chunks')
    .select('id, content, chunk_index')
    .eq('document_id', documentId)
    .order('chunk_index', { ascending: true })

  if (error) {
    console.error('Error fetching document chunks:', error)
    throw new Error('Failed to fetch document chunks')
  }

  return data || []
}

/**
 * Reprocess a document (delete existing chunks and reprocess)
 */
export async function reprocessDocument(
  documentId: string,
  buffer: Buffer,
  fileType: string,
): Promise<ProcessedDocument> {
  // Delete existing chunks
  await supabase
    .from('document_chunks')
    .delete()
    .eq('document_id', documentId)

  // Process document again
  return processDocument(documentId, buffer, fileType)
}

// ============================================================================
// Edge Function Integration
// ============================================================================

/**
 * Trigger Supabase Edge Function for document processing
 * Fire-and-forget - the Edge Function handles status updates
 *
 * Use this instead of processDocument() to offload heavy processing
 * to isolated Edge Function containers, avoiding Node.js heap limits.
 *
 * Set USE_EDGE_FUNCTION_PROCESSING=true in environment to enable.
 */
export async function triggerEdgeFunctionProcessing(
  documentId: string,
  filePath: string,
  fileType: string,
): Promise<void> {
  const supabaseUrl = process.env.SUPABASE_URL
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!supabaseUrl) {
    throw new Error('SUPABASE_URL not configured')
  }

  if (!supabaseServiceKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY not configured')
  }

  console.log(`Triggering Edge Function for document ${documentId}`)

  const response = await fetch(`${supabaseUrl}/functions/v1/process-document`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // Use service role key to bypass JWT verification
      Authorization: `Bearer ${supabaseServiceKey}`,
    },
    body: JSON.stringify({
      documentId,
      filePath,
      fileType,
    }),
  })

  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(`Edge Function error: ${response.status} - ${errorText}`)
  }

  const result = await response.json()
  console.log(`Edge Function triggered for document ${documentId}:`, result)
}

/**
 * Check if Edge Function processing is enabled
 */
export function isEdgeFunctionProcessingEnabled(): boolean {
  return process.env.USE_EDGE_FUNCTION_PROCESSING === 'true'
}

// ============================================================================
// AI-Based Document Extraction (New Pipeline)
// ============================================================================

/**
 * Check if AI-based extraction is enabled
 * This uses Claude/GPT for intelligent document parsing instead of Poppler
 */
export function isAIExtractionEnabled(): boolean {
  return process.env.USE_AI_EXTRACTION === 'true'
}

/**
 * Result from AI extraction Edge Function
 */
interface AIExtractionResult {
  status: 'ready' | 'error' | 'processing'
  documentId: string
  chunkCount?: number
  processingTimeMs?: number
  message?: string
  errorMessage?: string
}

/**
 * Trigger AI-based document parsing Edge Function
 * SYNCHRONOUS - Waits for processing to complete before returning
 *
 * This uses AI models (Claude/GPT) for intelligent document extraction,
 * which provides better results for complex PDFs, scanned documents,
 * and documents with tables/charts.
 *
 * Set USE_AI_EXTRACTION=true in environment to enable.
 *
 * @param documentId - The document record ID in the database
 * @param filePath - Path to the file in Supabase Storage
 * @param fileType - MIME type or extension of the file
 * @param fileName - Original filename for context
 * @returns Promise that resolves when processing completes (not just triggered)
 */
export async function triggerAIExtractionProcessing(
  documentId: string,
  filePath: string,
  fileType: string,
  fileName: string,
): Promise<AIExtractionResult> {
  const supabaseUrl = process.env.SUPABASE_URL
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!supabaseUrl) {
    throw new Error('SUPABASE_URL not configured')
  }

  if (!supabaseServiceKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY not configured')
  }

  console.log(`Triggering AI extraction Edge Function for document ${documentId}`)

  // Edge Function now processes SYNCHRONOUSLY
  // It will return when processing is complete, not when triggered
  const response = await fetch(`${supabaseUrl}/functions/v1/parse-document-ai`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // Use service role key to bypass JWT verification
      Authorization: `Bearer ${supabaseServiceKey}`,
    },
    body: JSON.stringify({
      documentId,
      filePath,
      fileType,
      fileName,
    }),
  })

  const result = await response.json()

  if (!response.ok) {
    console.error(`AI Extraction Edge Function error for document ${documentId}:`, result)
    throw new Error(`AI Extraction Edge Function error: ${response.status} - ${result.error || result.message || 'Unknown error'}`)
  }

  console.log(`AI Extraction Edge Function completed for document ${documentId}:`, result)

  return {
    status: result.status,
    documentId,
    chunkCount: result.chunkCount,
    processingTimeMs: result.processingTimeMs,
    message: result.message,
  }
}
