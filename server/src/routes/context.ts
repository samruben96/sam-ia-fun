/**
 * Context routes - Document and knowledge management
 * Handles document upload, URL scraping, custom instructions, and knowledge base
 */

import { Router, Response } from 'express'
import multer from 'multer'
import { authMiddleware, requireAgent } from '../middleware/auth.js'
import {
  validate,
  uuidParamSchema,
  paginationSchema,
  scrapeUrlSchema,
  customInstructionsSchema,
} from '../lib/validation.js'
import { asyncHandler, ApiError, sanitizeErrorMessage } from '../lib/errors.js'
import type { AuthenticatedRequest } from '../types/api.js'
import { supabase } from '../lib/supabase.js'
import { z } from 'zod'
import { validateCustomInstructions } from '../lib/security.js'

// Import services
import {
  createDocument,
  processDocument,
  listDocuments,
  getDocument,
  deleteDocument,
  verifyDocumentOwnership,
  triggerEdgeFunctionProcessing,
  isEdgeFunctionProcessingEnabled,
  triggerAIExtractionProcessing,
  isAIExtractionEnabled,
} from '../services/documents.js'
import {
  extractWithDocling,
  isDoclingEnabled,
} from '../services/docling.js'
import { generateEmbeddings } from '../services/rag.js'
import {
  scrapeAndStore,
  listKnowledgeEntries,
  deleteKnowledgeEntry,
  verifyKnowledgeEntryOwnership,
  refreshKnowledgeEntry,
} from '../services/scraper.js'
import {
  generateKnowledgeSummary,
  getRelevantContext,
  isEmbeddingAvailable,
  getEmbeddingConfig,
  generateEmbedding,
} from '../services/rag.js'
import { isDevelopment } from '../lib/config.js'

// ============================================================================
// Multer Configuration for File Uploads
// ============================================================================

const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
]

const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10MB

const storage = multer.memoryStorage()

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE,
  },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME_TYPES.includes(file.mimetype)) {
      cb(null, true)
    } else {
      cb(new Error(`File type ${file.mimetype} is not supported. Allowed types: PDF, DOCX, TXT, MD`))
    }
  },
})

// ============================================================================
// File Signature (Magic Number) Validation
// ============================================================================

/**
 * File signature definitions for security validation.
 * Maps MIME types to their expected magic number sequences.
 * This prevents file type spoofing by checking actual file content.
 */
const FILE_SIGNATURES: Record<string, Buffer[]> = {
  // PDF files start with %PDF
  'application/pdf': [Buffer.from([0x25, 0x50, 0x44, 0x46])],
  // DOCX files are ZIP archives, start with PK (0x50, 0x4B)
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': [
    Buffer.from([0x50, 0x4B, 0x03, 0x04]),
    Buffer.from([0x50, 0x4B, 0x05, 0x06]), // Empty archive
    Buffer.from([0x50, 0x4B, 0x07, 0x08]), // Spanned archive
  ],
  // Text files don't have magic numbers - validated by content check
  'text/plain': [],
  'text/markdown': [],
}

/**
 * Validate file signature (magic number) matches the declared MIME type.
 * This provides an extra layer of security against file type spoofing.
 *
 * @param buffer - File buffer to validate
 * @param expectedMimeType - The declared MIME type from the upload
 * @returns true if signature matches or no signature defined for type
 */
function validateFileSignature(buffer: Buffer, expectedMimeType: string): boolean {
  const signatures = FILE_SIGNATURES[expectedMimeType]

  // If no signature defined for this type (like text files), allow it
  if (!signatures || signatures.length === 0) {
    return true
  }

  // Check if buffer is large enough for signature check
  const minSignatureLength = Math.min(...signatures.map((sig) => sig.length))
  if (buffer.length < minSignatureLength) {
    return false
  }

  // Check if any defined signature matches
  return signatures.some((sig) => buffer.subarray(0, sig.length).equals(sig))
}

/**
 * Additional validation for text files to ensure they contain valid text content.
 * Checks for binary content that shouldn't be in text files.
 *
 * @param buffer - File buffer to validate
 * @returns true if buffer appears to contain valid text
 */
function validateTextContent(buffer: Buffer): boolean {
  // Check first 8KB for binary content indicators
  const checkLength = Math.min(buffer.length, 8192)
  const sample = buffer.subarray(0, checkLength)

  // Count null bytes and control characters (excluding common ones like tab, newline)
  let suspiciousBytes = 0
  for (let i = 0; i < sample.length; i++) {
    const byte = sample[i]
    // Null bytes are strong indicators of binary content
    if (byte === 0) {
      suspiciousBytes += 10
    }
    // Non-printable control characters (except tab, newline, carriage return)
    else if (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d) {
      suspiciousBytes++
    }
  }

  // If more than 1% suspicious bytes, likely binary
  return suspiciousBytes / sample.length < 0.01
}

// ============================================================================
// Additional Validation Schemas
// ============================================================================

const knowledgeBaseUploadSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(1000).optional(),
})

const refreshKnowledgeSchema = z.object({
  id: z.string().uuid('Invalid knowledge base entry ID'),
})

// ============================================================================
// Router Setup
// ============================================================================

const router = Router()

// ============================================================================
// Document Upload Routes
// ============================================================================

/**
 * POST /api/ia-me/context/documents
 * Upload a document for RAG processing
 *
 * Body: multipart/form-data
 * - file: The document file (PDF, DOCX, TXT, MD)
 * - name: Optional display name
 *
 * Response: Document metadata with processing status
 */
router.post(
  '/documents',
  authMiddleware,
  requireAgent,
  upload.single('file'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const agentId = req.user.agentId!
    const agencyId = req.user.agencyId

    if (!req.file) {
      throw ApiError.badRequest('No file provided')
    }

    const file = req.file
    const displayName = (req.body.name as string) || file.originalname

    // Validate file signature (magic number) for security
    if (!validateFileSignature(file.buffer, file.mimetype)) {
      throw ApiError.badRequest(
        'File content does not match declared type. The file may be corrupted or misidentified.',
      )
    }

    // Additional validation for text files
    if (
      (file.mimetype === 'text/plain' || file.mimetype === 'text/markdown') &&
      !validateTextContent(file.buffer)
    ) {
      throw ApiError.badRequest('File appears to contain binary content and is not a valid text file.')
    }

    // Determine file type
    const fileType = getFileTypeFromMime(file.mimetype)

    // Upload file to Supabase Storage
    const storagePath = `agents/${agentId}/${Date.now()}-${file.originalname}`
    const { error: uploadError } = await supabase.storage
      .from('documents')
      .upload(storagePath, file.buffer, {
        contentType: file.mimetype,
        upsert: false,
      })

    if (uploadError) {
      console.error('Storage upload error:', uploadError)
      throw ApiError.internal('Failed to upload file to storage')
    }

    // Create document record
    const doc = await createDocument({
      agentId,
      agencyId,
      name: displayName,
      filePath: storagePath,
      fileType,
      fileSize: file.size,
      metadata: {
        originalName: file.originalname,
        mimeType: file.mimetype,
      },
    })

    // Process document
    // Processing pipeline priority:
    // 1. Docling (USE_DOCLING=true) - Dedicated microservice on Render (RECOMMENDED)
    // 2. AI Extraction (USE_AI_EXTRACTION=true) - Edge Function (deprecated, has memory issues)
    // 3. Edge Function (USE_EDGE_FUNCTION_PROCESSING=true) - Offloads to Supabase Edge
    // 4. Local Poppler processing - Fallback for self-hosted deployments

    if (isDoclingEnabled()) {
      // Process with Docling microservice - SYNCHRONOUS processing
      // This is the recommended approach for production
      try {
        console.log(`Processing document ${doc.id} with Docling service`)

        // Update status to processing
        await supabase
          .from('documents')
          .update({ status: 'processing' })
          .eq('id', doc.id)

        // Extract text and chunks from Docling
        const extraction = await extractWithDocling(file.buffer, file.originalname)

        if (!extraction.success) {
          throw new Error(extraction.error || 'Docling extraction failed')
        }

        // Generate embeddings for chunks
        const chunkTexts = extraction.chunks.map((c) => c.content)
        const embeddings = await generateEmbeddings(chunkTexts)

        // Store chunks in database
        const chunkInserts = extraction.chunks.map((chunk, i) => ({
          document_id: doc.id,
          content: chunk.content,
          chunk_index: chunk.index,
          embedding: embeddings[i],
          metadata: {
            extractionMethod: 'docling',
            charCount: chunk.char_count,
            totalChunks: extraction.chunk_count,
          },
        }))

        // Insert all chunks
        const { error: insertError } = await supabase.from('document_chunks').insert(chunkInserts)

        if (insertError) {
          throw new Error(`Failed to insert chunks: ${insertError.message}`)
        }

        // Update document status to ready
        await supabase
          .from('documents')
          .update({
            status: 'ready',
            chunk_count: extraction.chunk_count,
            metadata: {
              originalName: file.originalname,
              mimeType: file.mimetype,
              extractionMethod: 'docling',
              processingTimeMs: extraction.processing_time_ms,
            },
          })
          .eq('id', doc.id)

        console.log(
          `Document ${doc.id} processed with Docling: ${extraction.chunk_count} chunks in ${extraction.processing_time_ms}ms`,
        )

        return res.status(201).json({
          id: doc.id,
          name: doc.name,
          type: doc.file_type,
          status: 'ready',
          chunkCount: extraction.chunk_count,
          processingMethod: 'docling',
          processingTimeMs: extraction.processing_time_ms,
          createdAt: doc.created_at,
        })
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error'
        console.error(`Docling processing failed for document ${doc.id}:`, errorMessage)

        // Update document status to error
        await supabase
          .from('documents')
          .update({
            status: 'error',
            error_message: errorMessage,
          })
          .eq('id', doc.id)

        // Fall back to other methods if Docling fails
        if (isAIExtractionEnabled()) {
          console.log(`Falling back to AI extraction for document ${doc.id}`)
          triggerAIExtractionProcessing(doc.id, storagePath, fileType, file.originalname).catch(
            (aiError) => {
              console.error(`AI extraction fallback also failed for ${doc.id}:`, aiError)
            },
          )
          return res.status(202).json({
            id: doc.id,
            name: doc.name,
            type: doc.file_type,
            status: 'pending',
            processingMethod: 'ai-extraction-fallback',
            message: 'Docling failed, falling back to AI extraction',
            createdAt: doc.created_at,
          })
        } else {
          // Fall back to local processing
          processDocument(doc.id, file.buffer, fileType).catch((localError) => {
            console.error(`Local processing fallback failed for ${doc.id}:`, localError)
          })
          return res.status(202).json({
            id: doc.id,
            name: doc.name,
            type: doc.file_type,
            status: 'pending',
            processingMethod: 'local-fallback',
            message: 'Docling failed, falling back to local processing',
            createdAt: doc.created_at,
          })
        }
      }
    } else if (isAIExtractionEnabled()) {
      // Legacy AI-based extraction pipeline (deprecated - has memory issues)
      triggerAIExtractionProcessing(doc.id, storagePath, fileType, file.originalname).catch(
        (error) => {
          console.error(`Error triggering AI extraction for document ${doc.id}:`, error)
          // Fall back to Edge Function processing if AI extraction fails
          if (isEdgeFunctionProcessingEnabled()) {
            triggerEdgeFunctionProcessing(doc.id, storagePath, fileType).catch((edgeError) => {
              console.error(`Edge Function fallback failed for document ${doc.id}:`, edgeError)
              // Final fallback to local processing
              processDocument(doc.id, file.buffer, fileType).catch((localError) => {
                console.error(`Local processing also failed for document ${doc.id}:`, localError)
              })
            })
          } else {
            // Fall back to local processing
            processDocument(doc.id, file.buffer, fileType).catch((localError) => {
              console.error(`Local processing fallback failed for document ${doc.id}:`, localError)
            })
          }
        },
      )

      // Return 202 Accepted for async processing
      return res.status(202).json({
        id: doc.id,
        name: doc.name,
        type: doc.file_type,
        status: 'pending',
        processingMethod: 'ai-extraction',
        message: 'Document uploaded and queued for AI-based processing',
        createdAt: doc.created_at,
      })
    } else if (isEdgeFunctionProcessingEnabled()) {
      triggerEdgeFunctionProcessing(doc.id, storagePath, fileType).catch((error) => {
        console.error(`Error triggering Edge Function for document ${doc.id}:`, error)
        // Fall back to local processing if Edge Function fails
        processDocument(doc.id, file.buffer, fileType).catch((localError) => {
          console.error(`Local processing also failed for document ${doc.id}:`, localError)
        })
      })
    } else {
      processDocument(doc.id, file.buffer, fileType).catch((error) => {
        console.error(`Error processing document ${doc.id}:`, error)
      })
    }

    res.status(201).json({
      id: doc.id,
      name: doc.name,
      type: doc.file_type,
      status: 'pending',
      createdAt: doc.created_at,
    })
  }),
)

/**
 * GET /api/ia-me/context/documents
 * List uploaded documents for the authenticated agent
 *
 * Query:
 * - page: number (default: 1)
 * - limit: number (default: 20, max: 100)
 */
router.get(
  '/documents',
  authMiddleware,
  requireAgent,
  validate({ query: paginationSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { page, limit } = req.query as unknown as { page: number; limit: number }
    const agentId = req.user.agentId!
    const agencyId = req.user.agencyId

    const { documents, total } = await listDocuments(agentId, agencyId, { page, limit })

    res.json({
      data: documents.map((doc) => ({
        id: doc.id,
        name: doc.name,
        type: doc.file_type,
        size: doc.file_size,
        status: doc.status,
        chunkCount: doc.chunk_count,
        errorMessage: doc.error_message,
        createdAt: doc.created_at,
        updatedAt: doc.updated_at,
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

/**
 * GET /api/ia-me/context/documents/:id
 * Get a specific document's details
 */
router.get(
  '/documents/:id',
  authMiddleware,
  requireAgent,
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params
    const agentId = req.user.agentId!
    const agencyId = req.user.agencyId

    const doc = await verifyDocumentOwnership(id, agentId, agencyId)
    if (!doc) {
      throw ApiError.notFound('Document')
    }

    res.json({
      id: doc.id,
      name: doc.name,
      type: doc.file_type,
      size: doc.file_size,
      status: doc.status,
      chunkCount: doc.chunk_count,
      errorMessage: doc.error_message,
      metadata: doc.metadata,
      createdAt: doc.created_at,
      updatedAt: doc.updated_at,
    })
  }),
)

/**
 * DELETE /api/ia-me/context/documents/:id
 * Delete a document and its embeddings
 *
 * Params:
 * - id: UUID of the document
 */
router.delete(
  '/documents/:id',
  authMiddleware,
  requireAgent,
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params
    const agentId = req.user.agentId!
    const agencyId = req.user.agencyId

    // Verify ownership
    const doc = await verifyDocumentOwnership(id, agentId, agencyId)
    if (!doc) {
      throw ApiError.notFound('Document')
    }

    // Delete from storage
    if (doc.file_path) {
      await supabase.storage.from('documents').remove([doc.file_path])
    }

    // Delete from database (chunks cascade)
    await deleteDocument(id)

    res.json({
      success: true,
      deleted: true,
    })
  }),
)

// ============================================================================
// Knowledge Base Routes
// ============================================================================

/**
 * POST /api/ia-me/context/knowledge-base
 * Upload a document to the knowledge base (same as documents, but categorized differently)
 */
router.post(
  '/knowledge-base',
  authMiddleware,
  requireAgent,
  upload.single('file'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const agentId = req.user.agentId!
    const agencyId = req.user.agencyId

    if (!req.file) {
      throw ApiError.badRequest('No file provided')
    }

    const file = req.file
    const displayName = (req.body.name as string) || file.originalname

    // Validate file signature (magic number) for security
    if (!validateFileSignature(file.buffer, file.mimetype)) {
      throw ApiError.badRequest(
        'File content does not match declared type. The file may be corrupted or misidentified.',
      )
    }

    // Additional validation for text files
    if (
      (file.mimetype === 'text/plain' || file.mimetype === 'text/markdown') &&
      !validateTextContent(file.buffer)
    ) {
      throw ApiError.badRequest('File appears to contain binary content and is not a valid text file.')
    }

    const fileType = getFileTypeFromMime(file.mimetype)

    // Upload to storage
    const storagePath = `agents/${agentId}/kb/${Date.now()}-${file.originalname}`
    const { error: uploadError } = await supabase.storage
      .from('documents')
      .upload(storagePath, file.buffer, {
        contentType: file.mimetype,
        upsert: false,
      })

    if (uploadError) {
      console.error('Storage upload error:', uploadError)
      throw ApiError.internal('Failed to upload file to storage')
    }

    // Create document with knowledge_base flag
    const doc = await createDocument({
      agentId,
      agencyId,
      name: displayName,
      filePath: storagePath,
      fileType,
      fileSize: file.size,
      metadata: {
        originalName: file.originalname,
        mimeType: file.mimetype,
        isKnowledgeBase: true,
      },
    })

    // Process document asynchronously - same pipeline as regular documents
    // Processing pipeline priority:
    // 1. AI Extraction (USE_AI_EXTRACTION=true) - Best quality, uses Claude/GPT
    // 2. Edge Function (USE_EDGE_FUNCTION_PROCESSING=true) - Offloads to Supabase Edge
    // 3. Local Poppler processing - Fallback for self-hosted deployments
    if (isAIExtractionEnabled()) {
      triggerAIExtractionProcessing(doc.id, storagePath, fileType, file.originalname).catch(
        (error) => {
          console.error(`Error triggering AI extraction for KB document ${doc.id}:`, error)
          // Fall back to Edge Function or local processing
          if (isEdgeFunctionProcessingEnabled()) {
            triggerEdgeFunctionProcessing(doc.id, storagePath, fileType).catch((edgeError) => {
              console.error(`Edge Function fallback failed for KB document ${doc.id}:`, edgeError)
              processDocument(doc.id, file.buffer, fileType).catch((localError) => {
                console.error(`Local processing also failed for KB document ${doc.id}:`, localError)
              })
            })
          } else {
            processDocument(doc.id, file.buffer, fileType).catch((localError) => {
              console.error(`Local processing fallback failed for KB document ${doc.id}:`, localError)
            })
          }
        },
      )

      return res.status(202).json({
        id: doc.id,
        name: doc.name,
        type: doc.file_type,
        status: 'pending',
        processingMethod: 'ai-extraction',
        message: 'Knowledge base document uploaded and queued for AI-based processing',
        createdAt: doc.created_at,
      })
    } else if (isEdgeFunctionProcessingEnabled()) {
      triggerEdgeFunctionProcessing(doc.id, storagePath, fileType).catch((error) => {
        console.error(`Error triggering Edge Function for KB document ${doc.id}:`, error)
        processDocument(doc.id, file.buffer, fileType).catch((localError) => {
          console.error(`Local processing also failed for KB document ${doc.id}:`, localError)
        })
      })
    } else {
      processDocument(doc.id, file.buffer, fileType).catch((error) => {
        console.error(`Error processing KB document ${doc.id}:`, error)
      })
    }

    res.status(201).json({
      id: doc.id,
      name: doc.name,
      type: doc.file_type,
      status: 'pending',
      createdAt: doc.created_at,
    })
  }),
)

/**
 * GET /api/ia-me/context/knowledge-base
 * List all knowledge base entries (documents + scraped URLs)
 */
router.get(
  '/knowledge-base',
  authMiddleware,
  requireAgent,
  validate({ query: paginationSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { page, limit } = req.query as unknown as { page: number; limit: number }
    const agentId = req.user.agentId!
    const agencyId = req.user.agencyId

    // Get both documents (with KB flag) and scraped entries
    const [docsResult, kbResult] = await Promise.all([
      listDocuments(agentId, agencyId, { page: 1, limit: 100 }),
      listKnowledgeEntries(agentId, agencyId, { page: 1, limit: 100 }),
    ])

    // Filter KB documents
    const kbDocs = docsResult.documents
      .filter((doc) => (doc.metadata as { isKnowledgeBase?: boolean })?.isKnowledgeBase)
      .map((doc) => ({
        id: doc.id,
        name: doc.name,
        type: 'document' as const,
        sourceType: doc.file_type,
        status: doc.status,
        chunkCount: doc.chunk_count,
        createdAt: doc.created_at,
        updatedAt: doc.updated_at,
      }))

    // Format scraped entries
    const kbScraped = kbResult.entries.map((entry) => ({
      id: entry.id,
      name: entry.title || entry.source_url,
      type: 'url' as const,
      sourceUrl: entry.source_url,
      status: 'ready' as const,
      lastScrapedAt: entry.last_scraped_at,
      createdAt: entry.created_at,
      updatedAt: entry.updated_at,
    }))

    // Combine and sort by creation date
    const allEntries = [...kbDocs, ...kbScraped].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )

    // Paginate
    const start = (page - 1) * limit
    const paginatedEntries = allEntries.slice(start, start + limit)
    const total = allEntries.length

    res.json({
      data: paginatedEntries,
      pagination: {
        page,
        limit,
        total,
        hasMore: page * limit < total,
      },
    })
  }),
)

/**
 * DELETE /api/ia-me/context/knowledge-base/:id
 * Delete a knowledge base entry (document or scraped URL)
 */
router.delete(
  '/knowledge-base/:id',
  authMiddleware,
  requireAgent,
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params
    const agentId = req.user.agentId!
    const agencyId = req.user.agencyId

    // Try to find as document first
    const doc = await verifyDocumentOwnership(id, agentId, agencyId)
    if (doc) {
      if (doc.file_path) {
        await supabase.storage.from('documents').remove([doc.file_path])
      }
      await deleteDocument(id)
      return res.json({ success: true, deleted: true })
    }

    // Try as knowledge base entry
    const isOwner = await verifyKnowledgeEntryOwnership(id, agentId, agencyId)
    if (isOwner) {
      await deleteKnowledgeEntry(id, agentId)
      return res.json({ success: true, deleted: true })
    }

    throw ApiError.notFound('Knowledge base entry')
  }),
)

/**
 * POST /api/ia-me/context/knowledge-base/scrape
 * Scrape a URL and add to knowledge base
 */
router.post(
  '/knowledge-base/scrape',
  authMiddleware,
  requireAgent,
  validate({ body: scrapeUrlSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { url } = req.body
    const agentId = req.user.agentId!
    const agencyId = req.user.agencyId

    // Scrape and store (async processing)
    const result = await scrapeAndStore(url, agentId, agencyId)

    if (result.status === 'error') {
      throw ApiError.badRequest(result.error || 'Failed to scrape URL')
    }

    res.status(201).json({
      id: result.id,
      title: result.title,
      url: result.url,
      wordCount: result.wordCount,
      status: 'ready',
    })
  }),
)

/**
 * POST /api/ia-me/context/knowledge-base/:id/refresh
 * Re-scrape an existing knowledge base URL entry
 */
router.post(
  '/knowledge-base/:id/refresh',
  authMiddleware,
  requireAgent,
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params
    const agentId = req.user.agentId!
    const agencyId = req.user.agencyId

    // Verify ownership
    const isOwner = await verifyKnowledgeEntryOwnership(id, agentId, agencyId)
    if (!isOwner) {
      throw ApiError.notFound('Knowledge base entry')
    }

    const result = await refreshKnowledgeEntry(id, agentId)

    if (result.status === 'error') {
      throw ApiError.badRequest(result.error || 'Failed to refresh URL')
    }

    res.json({
      id: result.id,
      title: result.title,
      url: result.url,
      wordCount: result.wordCount,
      status: 'ready',
      refreshedAt: new Date().toISOString(),
    })
  }),
)

/**
 * GET /api/ia-me/context/knowledge-base/summary
 * Get AI-generated summary of the agent's knowledge base
 */
router.get(
  '/knowledge-base/summary',
  authMiddleware,
  requireAgent,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const agentId = req.user.agentId!

    const summary = await generateKnowledgeSummary(agentId)

    res.json(summary)
  }),
)

// ============================================================================
// URL Scraping (Legacy route for backward compatibility)
// ============================================================================

/**
 * POST /api/ia-me/context/scrape
 * Scrape a URL to add to knowledge base
 * Legacy route - redirects to /knowledge-base/scrape logic
 */
router.post(
  '/scrape',
  authMiddleware,
  requireAgent,
  validate({ body: scrapeUrlSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { url } = req.body
    const agentId = req.user.agentId!
    const agencyId = req.user.agencyId

    const result = await scrapeAndStore(url, agentId, agencyId)

    if (result.status === 'error') {
      throw ApiError.badRequest(result.error || 'Failed to scrape URL')
    }

    res.status(201).json({
      id: result.id,
      url: result.url,
      title: result.title,
      status: 'ready',
      createdAt: new Date().toISOString(),
    })
  }),
)

// ============================================================================
// Custom Instructions
// ============================================================================

/**
 * GET /api/ia-me/context/instructions
 * Get current custom instructions for the agent
 */
router.get(
  '/instructions',
  authMiddleware,
  requireAgent,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const agentId = req.user.agentId!

    const { data: agent, error } = await supabase
      .from('agents')
      .select('custom_instructions, settings')
      .eq('id', agentId)
      .single()

    if (error) {
      throw ApiError.internal('Failed to fetch instructions')
    }

    const settings = (agent?.settings || {}) as {
      greeting?: string
      personality?: string
    }

    res.json({
      instructions: agent?.custom_instructions || '',
      greeting: settings.greeting || '',
      personality: settings.personality || '',
    })
  }),
)

/**
 * PUT /api/ia-me/context/instructions
 * Update custom instructions for the agent's AI assistant
 *
 * Body:
 * - instructions: string (optional) - Custom system prompt additions
 * - greeting: string (optional) - Initial greeting message
 * - personality: string (optional) - Personality traits description
 */
router.put(
  '/instructions',
  authMiddleware,
  requireAgent,
  validate({ body: customInstructionsSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { instructions, greeting, personality } = req.body
    const agentId = req.user.agentId!

    // Get current settings
    const { data: agent, error: fetchError } = await supabase
      .from('agents')
      .select('settings')
      .eq('id', agentId)
      .single()

    if (fetchError) {
      throw ApiError.internal('Failed to fetch agent')
    }

    const currentSettings = (agent?.settings || {}) as Record<string, unknown>

    // Build update object
    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    }

    // Validate and sanitize custom instructions for prompt injection protection
    if (instructions !== undefined) {
      const validation = validateCustomInstructions(instructions)

      if (validation.warnings.length > 0) {
        console.warn('Custom instructions sanitized for agent:', agentId, validation.warnings)
      }

      updates.custom_instructions = validation.sanitized
    }

    // Update settings for greeting and personality
    const newSettings = { ...currentSettings }
    if (greeting !== undefined) {
      newSettings.greeting = greeting
    }
    if (personality !== undefined) {
      newSettings.personality = personality
    }
    updates.settings = newSettings

    // Apply updates
    const { error: updateError } = await supabase
      .from('agents')
      .update(updates)
      .eq('id', agentId)

    if (updateError) {
      throw ApiError.internal('Failed to update instructions')
    }

    res.json({
      success: true,
      instructions: instructions ?? agent?.settings?.custom_instructions,
      greeting: newSettings.greeting || '',
      personality: newSettings.personality || '',
      updatedAt: new Date().toISOString(),
    })
  }),
)

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Get file type from MIME type
 */
function getFileTypeFromMime(mimeType: string): string {
  switch (mimeType) {
    case 'application/pdf':
      return 'pdf'
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return 'docx'
    case 'text/plain':
      return 'txt'
    case 'text/markdown':
      return 'md'
    default:
      return 'unknown'
  }
}

// ============================================================================
// Development Test Endpoints
// ============================================================================

/**
 * GET /api/ia-me/context/test-rag
 * Test the RAG pipeline - development only
 *
 * Query:
 * - query: string (required) - The search query
 * - agentId: string (optional) - Agent ID to scope search (uses test agent if not provided)
 *
 * Response: RAG context results with sources
 */
router.get(
  '/test-rag',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    // Only allow in development mode
    if (!isDevelopment) {
      throw ApiError.forbidden('Test endpoint only available in development mode')
    }

    const query = req.query.query as string
    const agentId = req.query.agentId as string

    if (!query) {
      throw ApiError.badRequest('Query parameter is required')
    }

    // Check embedding availability
    const embeddingAvailable = isEmbeddingAvailable()
    const embeddingConfig = getEmbeddingConfig()

    if (!embeddingAvailable) {
      return res.status(503).json({
        error: 'Embedding service not available',
        message: 'OpenAI API key not configured. Set OPENAI_API_KEY environment variable.',
        config: embeddingConfig,
      })
    }

    // If no agentId provided, try to get the first available agent for testing
    let testAgentId = agentId
    if (!testAgentId) {
      const { data: agents } = await supabase.from('agents').select('id').limit(1)
      if (agents && agents.length > 0) {
        testAgentId = agents[0].id
      } else {
        return res.status(400).json({
          error: 'No agent available',
          message: 'Please provide an agentId query parameter or create an agent first.',
        })
      }
    }

    try {
      // Test embedding generation
      const testEmbedding = await generateEmbedding('test embedding generation')

      // Get RAG context
      const ragResult = await getRelevantContext(query, testAgentId, undefined, {
        maxResults: 5,
        includeDocuments: true,
        includeKnowledgeBase: true,
        includeAttachments: false,
      })

      res.json({
        success: true,
        query,
        agentId: testAgentId,
        embeddingConfig,
        embeddingTest: {
          dimensions: testEmbedding.length,
          sample: testEmbedding.slice(0, 5),
        },
        ragResults: {
          contextLength: ragResult.context.length,
          sourcesCount: ragResult.sources.length,
          sources: ragResult.sources,
          contextPreview:
            ragResult.context.length > 500
              ? ragResult.context.slice(0, 500) + '...'
              : ragResult.context,
        },
      })
    } catch (error) {
      // SECURITY: Sanitize error message even in development to prevent accidental exposure
      const rawMessage = error instanceof Error ? error.message : 'Unknown error'
      const errorMessage = sanitizeErrorMessage(rawMessage)
      console.error('Test RAG error:', error) // Log full error server-side
      res.status(500).json({
        success: false,
        error: errorMessage,
        query,
        agentId: testAgentId,
        embeddingConfig,
      })
    }
  }),
)

/**
 * GET /api/ia-me/context/test-pipeline
 * Test the document processing pipeline - development only
 *
 * Response: Pipeline health status
 */
router.get(
  '/test-pipeline',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    // Only allow in development mode
    if (!isDevelopment) {
      throw ApiError.forbidden('Test endpoint only available in development mode')
    }

    const results: {
      embeddingService: { available: boolean; config: ReturnType<typeof getEmbeddingConfig>; error?: string }
      supabaseConnection: { available: boolean; error?: string }
      documentChunksTable: { exists: boolean; count?: number; error?: string }
      knowledgeBaseTable: { exists: boolean; count?: number; error?: string }
      matchFunctions: { documentChunks: boolean; knowledgeBase: boolean; error?: string }
    } = {
      embeddingService: {
        available: isEmbeddingAvailable(),
        config: getEmbeddingConfig(),
      },
      supabaseConnection: { available: false },
      documentChunksTable: { exists: false },
      knowledgeBaseTable: { exists: false },
      matchFunctions: { documentChunks: false, knowledgeBase: false },
    }

    // Test Supabase connection
    try {
      const { data, error } = await supabase.from('agents').select('id').limit(1)
      if (error) throw error
      results.supabaseConnection.available = true
    } catch (error) {
      results.supabaseConnection.error =
        error instanceof Error ? error.message : 'Connection failed'
    }

    // Test document_chunks table
    try {
      const { count, error } = await supabase
        .from('document_chunks')
        .select('*', { count: 'exact', head: true })
      if (error) throw error
      results.documentChunksTable = { exists: true, count: count || 0 }
    } catch (error) {
      results.documentChunksTable.error =
        error instanceof Error ? error.message : 'Table check failed'
    }

    // Test knowledge_base table
    try {
      const { count, error } = await supabase
        .from('knowledge_base')
        .select('*', { count: 'exact', head: true })
      if (error) throw error
      results.knowledgeBaseTable = { exists: true, count: count || 0 }
    } catch (error) {
      results.knowledgeBaseTable.error =
        error instanceof Error ? error.message : 'Table check failed'
    }

    // Test RPC functions exist (by checking if they can be called with invalid params)
    try {
      // Create a zero vector for testing (won't match anything but validates function exists)
      const zeroVector = new Array(1536).fill(0)

      const { error: docError } = await supabase.rpc('match_document_chunks', {
        query_embedding: zeroVector,
        match_threshold: 0.99,
        match_count: 1,
        p_agent_id: null,
        p_agency_id: null,
      })
      results.matchFunctions.documentChunks = !docError

      const { error: kbError } = await supabase.rpc('match_knowledge_base', {
        query_embedding: zeroVector,
        match_threshold: 0.99,
        match_count: 1,
        p_agent_id: null,
        p_agency_id: null,
      })
      results.matchFunctions.knowledgeBase = !kbError

      if (docError || kbError) {
        results.matchFunctions.error = docError?.message || kbError?.message
      }
    } catch (error) {
      results.matchFunctions.error =
        error instanceof Error ? error.message : 'Function check failed'
    }

    // Calculate overall health
    const isHealthy =
      results.embeddingService.available &&
      results.supabaseConnection.available &&
      results.documentChunksTable.exists &&
      results.knowledgeBaseTable.exists &&
      results.matchFunctions.documentChunks &&
      results.matchFunctions.knowledgeBase

    res.json({
      healthy: isHealthy,
      timestamp: new Date().toISOString(),
      results,
    })
  }),
)

// ============================================================================
// Webhook Endpoints for Edge Function Callbacks
// ============================================================================

/**
 * Validation schema for document processing webhook payload
 */
const documentProcessedWebhookSchema = z.object({
  documentId: z.string().uuid('Invalid document ID'),
  status: z.enum(['ready', 'error']),
  chunkCount: z.number().int().min(0).optional(),
  errorMessage: z.string().optional(),
  processingTimeMs: z.number().optional(),
  extractionMethod: z.string().optional(),
})

/**
 * POST /api/ia-me/context/webhooks/document-processed
 * Webhook endpoint for Edge Function to call when document processing completes
 *
 * This endpoint is called by the parse-document-ai Edge Function to update
 * the document status after async processing completes.
 *
 * Security: Validates the request comes from Supabase Edge Functions
 * by checking the Authorization header contains the service role key.
 *
 * Body:
 * - documentId: UUID of the processed document
 * - status: 'ready' | 'error'
 * - chunkCount: Number of chunks created (if successful)
 * - errorMessage: Error description (if failed)
 * - processingTimeMs: Time taken to process (optional)
 * - extractionMethod: Method used for extraction (optional)
 */
router.post(
  '/webhooks/document-processed',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    // Validate webhook secret/authorization
    // The Edge Function should send the service role key in the Authorization header
    const authHeader = req.headers.authorization
    const expectedKey = process.env.SUPABASE_SERVICE_ROLE_KEY

    if (!expectedKey) {
      console.error('SUPABASE_SERVICE_ROLE_KEY not configured for webhook validation')
      throw ApiError.internal('Webhook configuration error')
    }

    // Extract bearer token from header
    const providedKey = authHeader?.replace('Bearer ', '')

    if (!providedKey || providedKey !== expectedKey) {
      console.warn('Unauthorized webhook attempt from:', req.ip)
      throw ApiError.unauthorized('Invalid webhook authorization')
    }

    // Validate request body
    const parseResult = documentProcessedWebhookSchema.safeParse(req.body)
    if (!parseResult.success) {
      throw ApiError.badRequest(`Invalid webhook payload: ${parseResult.error.message}`)
    }

    const { documentId, status, chunkCount, errorMessage, processingTimeMs, extractionMethod } =
      parseResult.data

    console.log(
      `Document processing webhook received for ${documentId}: status=${status}, chunks=${chunkCount || 0}`,
    )

    // Update document in database
    const updateData: Record<string, unknown> = {
      status,
      updated_at: new Date().toISOString(),
    }

    if (status === 'ready') {
      updateData.chunk_count = chunkCount || 0
      updateData.error_message = null
    } else if (status === 'error') {
      updateData.error_message = errorMessage || 'Unknown processing error'
    }

    // Add processing metadata if provided
    if (processingTimeMs || extractionMethod) {
      // Get current metadata to merge
      const { data: currentDoc } = await supabase
        .from('documents')
        .select('metadata')
        .eq('id', documentId)
        .single()

      const currentMetadata = (currentDoc?.metadata as Record<string, unknown>) || {}
      updateData.metadata = {
        ...currentMetadata,
        ...(processingTimeMs && { processingTimeMs }),
        ...(extractionMethod && { extractionMethod }),
        webhookReceivedAt: new Date().toISOString(),
      }
    }

    const { error: updateError } = await supabase
      .from('documents')
      .update(updateData)
      .eq('id', documentId)

    if (updateError) {
      console.error(`Failed to update document ${documentId} via webhook:`, updateError)
      throw ApiError.internal('Failed to update document status')
    }

    console.log(`Document ${documentId} status updated to ${status} via webhook`)

    res.json({
      success: true,
      documentId,
      status,
      updatedAt: new Date().toISOString(),
    })
  }),
)

/**
 * GET /api/ia-me/context/documents/:id/status
 * Get processing status for a document (polling endpoint)
 *
 * This endpoint is used by the frontend to poll for document processing status
 * when using async processing via Edge Functions.
 */
router.get(
  '/documents/:id/status',
  authMiddleware,
  requireAgent,
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params
    const agentId = req.user.agentId!
    const agencyId = req.user.agencyId

    const doc = await verifyDocumentOwnership(id, agentId, agencyId)
    if (!doc) {
      throw ApiError.notFound('Document')
    }

    const metadata = doc.metadata as Record<string, unknown>

    res.json({
      id: doc.id,
      status: doc.status,
      chunkCount: doc.chunk_count,
      errorMessage: doc.error_message,
      processingMethod: metadata?.extractionMethod || 'unknown',
      processingTimeMs: metadata?.processingTimeMs,
      updatedAt: doc.updated_at,
    })
  }),
)

export default router
