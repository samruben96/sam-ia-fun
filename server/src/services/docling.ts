/**
 * Docling Service Client
 *
 * Client for communicating with the Docling document processing microservice.
 * Replaces Edge Function-based document extraction.
 */

// =============================================================================
// Types
// =============================================================================

export interface DoclingChunk {
  content: string
  index: number
  char_count: number
}

export interface DoclingExtractionResult {
  success: boolean
  text: string
  chunks: DoclingChunk[]
  chunk_count: number
  extraction_method: string
  processing_time_ms: number
  error?: string
}

export interface DoclingChunkWithEmbedding {
  content: string
  index: number
  embedding: number[]
}

export interface DoclingEmbeddingResult {
  success: boolean
  chunks: DoclingChunkWithEmbedding[]
  error?: string
}

// =============================================================================
// Configuration
// =============================================================================

const DOCLING_SERVICE_URL = process.env.DOCLING_SERVICE_URL || 'http://localhost:8000'
const DOCLING_TIMEOUT_MS = 300000 // 5 minutes for large documents

// =============================================================================
// Feature Flag
// =============================================================================

/**
 * Check if Docling processing is enabled
 */
export function isDoclingEnabled(): boolean {
  return process.env.USE_DOCLING === 'true'
}

// =============================================================================
// Client Functions
// =============================================================================

/**
 * Extract text and chunks from a document using Docling service
 *
 * @param fileBuffer - The file buffer to process
 * @param fileName - Original filename (used for type detection)
 * @param chunkSize - Target chunk size (default: 2000)
 * @param chunkOverlap - Overlap between chunks (default: 200)
 */
export async function extractWithDocling(
  fileBuffer: Buffer,
  fileName: string,
  chunkSize: number = 2000,
  chunkOverlap: number = 200,
): Promise<DoclingExtractionResult> {
  const url = new URL('/extract', DOCLING_SERVICE_URL)
  url.searchParams.set('chunk_size', chunkSize.toString())
  url.searchParams.set('chunk_overlap', chunkOverlap.toString())

  // Create FormData with the file
  const formData = new FormData()
  formData.append('file', new Blob([fileBuffer]), fileName)

  console.log(`Calling Docling service: ${url.toString()}`)
  const startTime = Date.now()

  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), DOCLING_TIMEOUT_MS)

    const response = await fetch(url.toString(), {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    })

    clearTimeout(timeoutId)

    const result: DoclingExtractionResult = await response.json()

    const elapsed = Date.now() - startTime
    console.log(`Docling extraction completed in ${elapsed}ms: ${result.chunk_count} chunks`)

    if (!response.ok) {
      throw new Error(result.error || `Docling service error: ${response.status}`)
    }

    return result
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`Docling service timeout after ${DOCLING_TIMEOUT_MS / 1000}s`)
    }
    throw error
  }
}

/**
 * Extract text and generate embeddings in one call
 *
 * Note: This requires OPENAI_API_KEY to be set in the Docling service.
 * If not set, use extractWithDocling() and generate embeddings separately.
 */
export async function extractWithDoclingAndEmbeddings(
  fileBuffer: Buffer,
  fileName: string,
  chunkSize: number = 2000,
): Promise<DoclingEmbeddingResult> {
  const url = new URL('/extract-with-embeddings', DOCLING_SERVICE_URL)
  url.searchParams.set('chunk_size', chunkSize.toString())

  const formData = new FormData()
  formData.append('file', new Blob([fileBuffer]), fileName)

  console.log(`Calling Docling service (with embeddings): ${url.toString()}`)
  const startTime = Date.now()

  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), DOCLING_TIMEOUT_MS)

    const response = await fetch(url.toString(), {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    })

    clearTimeout(timeoutId)

    const result: DoclingEmbeddingResult = await response.json()

    const elapsed = Date.now() - startTime
    console.log(`Docling extraction+embeddings completed in ${elapsed}ms: ${result.chunks?.length || 0} chunks`)

    if (!response.ok) {
      throw new Error(result.error || `Docling service error: ${response.status}`)
    }

    return result
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`Docling service timeout after ${DOCLING_TIMEOUT_MS / 1000}s`)
    }
    throw error
  }
}

/**
 * Check if Docling service is healthy
 */
export async function checkDoclingHealth(): Promise<boolean> {
  try {
    const response = await fetch(`${DOCLING_SERVICE_URL}/health`, {
      method: 'GET',
    })

    if (!response.ok) {
      return false
    }

    const health = await response.json()
    return health.status === 'healthy'
  } catch {
    return false
  }
}
