/**
 * Supabase Edge Function: process-document
 *
 * Handles document processing (PDF/DOCX/TXT) with text extraction, chunking,
 * and embedding generation. Offloads heavy processing from Node.js server
 * to avoid memory heap overflow issues.
 *
 * Memory-safe design:
 * - Uses O(n) array pattern for text cleaning
 * - Processes chunks in small batches (3 at a time)
 * - Isolated memory per invocation
 */

import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'jsr:@supabase/supabase-js@2'

// Configuration - matching Node.js implementation
const CHUNK_CONFIG = {
  targetSize: 2000,
  minSize: 500,
  maxSize: 4000,
  overlap: 200,
}

const EMBEDDING_MODEL = 'text-embedding-3-small'
const EMBEDDING_DIMENSIONS = 1536
const BATCH_SIZE = 3 // Reduced for lower memory usage

// Chunk separators in priority order
const SEPARATORS = ['\n\n\n', '\n\n', '\n', '. ', '? ', '! ', '; ', ', ', ' ', '']

interface ProcessRequest {
  documentId: string
  filePath: string
  fileType: string
}

interface OpenAIEmbeddingResponse {
  data: Array<{ embedding: number[] }>
}

// Initialize Supabase client
const supabaseUrl = Deno.env.get('SUPABASE_URL')!
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const openaiApiKey = Deno.env.get('OPENAI_API_KEY')

const supabase = createClient(supabaseUrl, supabaseServiceKey)

Deno.serve(async (req: Request) => {
  // Only accept POST requests
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 })
  }

  // Verify OpenAI API key is configured
  if (!openaiApiKey) {
    console.error('OPENAI_API_KEY not configured')
    return new Response(JSON.stringify({ error: 'Server configuration error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  try {
    const { documentId, filePath, fileType }: ProcessRequest = await req.json()

    if (!documentId || !filePath || !fileType) {
      return new Response(JSON.stringify({ error: 'Missing required fields: documentId, filePath, fileType' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    console.log(`Processing document ${documentId}: ${filePath} (${fileType})`)

    // Process in background to return quickly
    // @ts-ignore - EdgeRuntime.waitUntil is available in Supabase Edge Functions
    EdgeRuntime.waitUntil(processDocument(documentId, filePath, fileType))

    return new Response(JSON.stringify({ status: 'processing', documentId }), {
      status: 202,
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (error) {
    console.error('Request error:', error)
    return new Response(JSON.stringify({ error: 'Invalid request body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }
})

/**
 * Main document processing pipeline
 */
async function processDocument(documentId: string, filePath: string, fileType: string): Promise<void> {
  try {
    // Update status to processing
    await updateDocumentStatus(documentId, 'processing')

    // Download file from Storage
    const { data: fileData, error: downloadError } = await supabase.storage.from('documents').download(filePath)

    if (downloadError || !fileData) {
      throw new Error(`Failed to download file: ${downloadError?.message}`)
    }

    // Convert Blob to Uint8Array for processing
    const buffer = new Uint8Array(await fileData.arrayBuffer())
    console.log(`Downloaded file: ${buffer.length} bytes`)

    // Extract text based on file type
    const text = await extractText(buffer, fileType)

    if (!text || text.length < 10) {
      throw new Error('Document contains no extractable text')
    }

    console.log(`Extracted text: ${text.length} characters`)

    // Chunk the text
    const chunks = chunkTextRecursive(text)

    if (chunks.length === 0) {
      throw new Error('Failed to create text chunks from document')
    }

    console.log(`Created ${chunks.length} chunks`)

    // Process chunks in batches
    let processedChunks = 0
    for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
      const batch = chunks.slice(i, i + BATCH_SIZE)
      await processBatch(documentId, batch, i, chunks.length)
      processedChunks += batch.length
      console.log(`Processed ${processedChunks}/${chunks.length} chunks`)
    }

    // Update status to ready
    await supabase
      .from('documents')
      .update({
        status: 'ready',
        chunk_count: processedChunks,
        updated_at: new Date().toISOString(),
      })
      .eq('id', documentId)

    console.log(`Document ${documentId} processed successfully: ${processedChunks} chunks`)
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'
    console.error(`Error processing document ${documentId}:`, errorMessage)
    await updateDocumentStatus(documentId, 'error', errorMessage)
  }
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
    console.error(`Failed to update document status: ${error.message}`)
  }
}

/**
 * Extract text from document based on file type
 */
async function extractText(buffer: Uint8Array, fileType: string): Promise<string> {
  const normalizedType = fileType.toLowerCase()

  switch (normalizedType) {
    case 'pdf':
    case 'application/pdf':
      return await extractPdfText(buffer)

    case 'txt':
    case 'text/plain':
    case 'md':
    case 'text/markdown':
      return cleanTextLight(new TextDecoder().decode(buffer))

    case 'docx':
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return await extractDocxText(buffer)

    default:
      throw new Error(`Unsupported file type: ${fileType}`)
  }
}

/**
 * Extract text from PDF using pdf-parse
 * Note: Uses dynamic import for npm compatibility
 */
async function extractPdfText(buffer: Uint8Array): Promise<string> {
  try {
    // Use pdf-parse via npm import
    // @ts-ignore - Dynamic npm import
    const pdfParse = (await import('npm:pdf-parse@1.1.1')).default

    // Convert Uint8Array to Buffer-like object that pdf-parse expects
    const result = await pdfParse(buffer)

    if (!result.text) {
      throw new Error('PDF contains no extractable text')
    }

    return cleanTextLight(result.text)
  } catch (error) {
    console.error('PDF extraction error:', error)
    throw new Error(`Failed to extract PDF text: ${error instanceof Error ? error.message : 'Unknown error'}`)
  }
}

/**
 * Extract text from DOCX file
 * DOCX is a ZIP archive containing XML files
 */
async function extractDocxText(buffer: Uint8Array): Promise<string> {
  try {
    // Use fflate for ZIP decompression (lightweight, works in Deno)
    // @ts-ignore - Dynamic npm import
    const { unzipSync } = await import('npm:fflate@0.8.2')

    const unzipped = unzipSync(buffer)
    const documentXml = unzipped['word/document.xml']

    if (!documentXml) {
      throw new Error('Invalid DOCX: missing word/document.xml')
    }

    const xmlContent = new TextDecoder().decode(documentXml)

    // Extract text from XML (simple regex for paragraphs and text runs)
    const text = xmlContent
      .replace(/<w:t[^>]*>([^<]*)<\/w:t>/g, '$1')
      .replace(/<w:p[^>]*>/g, '\n')
      .replace(/<[^>]+>/g, '')

    return cleanTextLight(text)
  } catch (error) {
    console.error('DOCX extraction error:', error)
    throw new Error(`Failed to extract DOCX text: ${error instanceof Error ? error.message : 'Unknown error'}`)
  }
}

/**
 * Light text cleaning - O(n) array pattern
 * Avoids O(n^2) string concatenation that caused memory issues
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
  chunkSize: number = CHUNK_CONFIG.targetSize,
  overlap: number = CHUNK_CONFIG.overlap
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
    if (chunk.length >= CHUNK_CONFIG.minSize || currentPosition + chunkSize >= text.length) {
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

    if (lastIndex !== -1 && lastIndex >= CHUNK_CONFIG.minSize - searchStart) {
      return searchStart + lastIndex + separator.length
    }
  }

  return targetPosition
}

/**
 * Process a batch of chunks: generate embeddings and insert into database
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
        model: EMBEDDING_MODEL,
        input: truncatedTexts,
        dimensions: EMBEDDING_DIMENSIONS,
      }),
    })

    if (!response.ok) {
      const errorText = await response.text()
      throw new Error(`OpenAI API error: ${response.status} - ${errorText}`)
    }

    const data: OpenAIEmbeddingResponse = await response.json()
    return data.data.map((d) => d.embedding)
  } catch (error) {
    console.error('OpenAI embedding error:', error)
    throw new Error(`Failed to generate embeddings: ${error instanceof Error ? error.message : 'Unknown error'}`)
  }
}
