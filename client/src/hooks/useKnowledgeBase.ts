import { useState, useCallback, useEffect, useRef } from 'react'
import { knowledgeBaseApi } from '@/lib/api'
import {
  type Document,
  type KnowledgeSummary,
  type DocumentUploadProgress,
  validateFile,
} from '@/types/document'

interface UseKnowledgeBaseOptions {
  autoLoad?: boolean
}

/**
 * Extended upload progress that includes document processing status
 */
interface ExtendedUploadProgress extends DocumentUploadProgress {
  /** Document status from the async processing pipeline */
  processingStatus?: 'pending' | 'processing' | 'ready' | 'failed'
  /** Error message from processing */
  processingError?: string
  /** Number of chunks created */
  chunkCount?: number
}

interface UseKnowledgeBaseReturn {
  // State
  documents: Document[]
  summary: KnowledgeSummary | null
  customInstructions: string
  isLoadingDocuments: boolean
  isLoadingSummary: boolean
  isSavingInstructions: boolean
  isGeneratingSummary: boolean
  uploadProgress: ExtendedUploadProgress[]
  error: string | null
  /** Documents currently being processed by AI extraction */
  processingDocuments: string[]

  // Actions
  loadDocuments: () => Promise<void>
  uploadDocument: (file: File) => Promise<void>
  uploadDocuments: (files: File[]) => Promise<void>
  deleteDocument: (id: string) => Promise<void>
  loadSummary: () => Promise<void>
  generateSummary: () => Promise<void>
  loadInstructions: () => Promise<void>
  saveInstructions: (instructions: string) => Promise<void>
  clearError: () => void
  clearUploadProgress: () => void
}

/** Polling interval for document status (ms) */
const POLL_INTERVAL = 2000
/** Maximum poll retries before timeout (60 * 2s = 2 minutes) */
const MAX_POLL_RETRIES = 60

/**
 * Hook for managing knowledge base documents, summary, and custom instructions
 * with async document processing status polling
 */
export function useKnowledgeBase(
  options: UseKnowledgeBaseOptions = {}
): UseKnowledgeBaseReturn {
  const { autoLoad = true } = options

  // State
  const [documents, setDocuments] = useState<Document[]>([])
  const [summary, setSummary] = useState<KnowledgeSummary | null>(null)
  const [customInstructions, setCustomInstructions] = useState('')
  const [isLoadingDocuments, setIsLoadingDocuments] = useState(false)
  const [isLoadingSummary, setIsLoadingSummary] = useState(false)
  const [isSavingInstructions, setIsSavingInstructions] = useState(false)
  const [isGeneratingSummary, setIsGeneratingSummary] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<ExtendedUploadProgress[]>([])
  const [error, setError] = useState<string | null>(null)
  const [processingDocuments, setProcessingDocuments] = useState<string[]>([])

  // Refs for cleanup
  const pollingIntervalsRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map())
  const pollRetriesRef = useRef<Map<string, number>>(new Map())
  const isMountedRef = useRef(true)

  // Cleanup polling intervals
  const clearPollingInterval = useCallback((documentId: string) => {
    const interval = pollingIntervalsRef.current.get(documentId)
    if (interval) {
      clearInterval(interval)
      pollingIntervalsRef.current.delete(documentId)
    }
    pollRetriesRef.current.delete(documentId)
  }, [])

  const clearAllPollingIntervals = useCallback(() => {
    pollingIntervalsRef.current.forEach((interval) => clearInterval(interval))
    pollingIntervalsRef.current.clear()
    pollRetriesRef.current.clear()
  }, [])

  // Poll document status
  const pollDocumentStatus = useCallback(
    async (documentId: string, file: File) => {
      if (!isMountedRef.current) return

      const retries = pollRetriesRef.current.get(documentId) || 0

      try {
        const response = await knowledgeBaseApi.getDocumentStatus(documentId)

        if (!isMountedRef.current) return

        // Update upload progress with processing status
        setUploadProgress((prev) =>
          prev.map((p) =>
            p.documentId === documentId
              ? {
                  ...p,
                  processingStatus: response.status,
                  processingError: response.error_message,
                  chunkCount: response.chunk_count,
                  status:
                    response.status === 'ready'
                      ? 'complete'
                      : response.status === 'failed'
                        ? 'error'
                        : 'processing',
                  error: response.error_message,
                }
              : p
          )
        )

        if (response.status === 'ready') {
          // Processing complete - stop polling and refresh documents
          clearPollingInterval(documentId)
          setProcessingDocuments((prev) => prev.filter((id) => id !== documentId))
          // Refresh the documents list to get updated data
          await loadDocumentsInternal()
        } else if (response.status === 'failed') {
          // Processing failed - stop polling
          clearPollingInterval(documentId)
          setProcessingDocuments((prev) => prev.filter((id) => id !== documentId))
          setError(`Document "${file.name}" processing failed: ${response.error_message}`)
        } else {
          // Still processing - check retry count
          const newRetries = retries + 1
          pollRetriesRef.current.set(documentId, newRetries)

          if (newRetries >= MAX_POLL_RETRIES) {
            // Timeout - stop polling
            clearPollingInterval(documentId)
            setProcessingDocuments((prev) => prev.filter((id) => id !== documentId))
            setUploadProgress((prev) =>
              prev.map((p) =>
                p.documentId === documentId
                  ? {
                      ...p,
                      status: 'error',
                      error: 'Processing timed out',
                      processingStatus: 'failed',
                      processingError: 'Processing timed out',
                    }
                  : p
              )
            )
            setError(`Document "${file.name}" processing timed out`)
          }
        }
      } catch (err) {
        // Network error - increment retry and continue
        const newRetries = retries + 1
        pollRetriesRef.current.set(documentId, newRetries)

        if (newRetries >= MAX_POLL_RETRIES) {
          clearPollingInterval(documentId)
          setProcessingDocuments((prev) => prev.filter((id) => id !== documentId))
          setUploadProgress((prev) =>
            prev.map((p) =>
              p.documentId === documentId
                ? {
                    ...p,
                    status: 'error',
                    error: 'Failed to check processing status',
                    processingStatus: 'failed',
                    processingError: 'Failed to check processing status',
                  }
                : p
            )
          )
        }
      }
    },
    [clearPollingInterval]
  )

  // Start polling for a document
  const startStatusPolling = useCallback(
    (documentId: string, file: File) => {
      // Clear any existing polling for this document
      clearPollingInterval(documentId)

      // Track as processing
      setProcessingDocuments((prev) => [...prev.filter((id) => id !== documentId), documentId])

      // Poll immediately
      pollDocumentStatus(documentId, file)

      // Set up interval
      const interval = setInterval(() => pollDocumentStatus(documentId, file), POLL_INTERVAL)
      pollingIntervalsRef.current.set(documentId, interval)
    },
    [clearPollingInterval, pollDocumentStatus]
  )

  // Internal load documents (doesn't set loading state, for refresh after processing)
  const loadDocumentsInternal = useCallback(async () => {
    try {
      const data = await knowledgeBaseApi.getDocuments()
      if (isMountedRef.current) {
        setDocuments(data.documents || [])
      }
    } catch (err) {
      // Silent fail for internal refresh
      console.warn('Failed to refresh documents:', err)
    }
  }, [])

  // Load documents
  const loadDocuments = useCallback(async () => {
    setIsLoadingDocuments(true)
    setError(null)

    try {
      const data = await knowledgeBaseApi.getDocuments()
      setDocuments(data.documents || [])

      // Check for any documents that are still processing and start polling
      const processingDocs = (data.documents || []).filter(
        (doc: Document) => doc.status === 'pending' || doc.status === 'processing'
      )

      processingDocs.forEach((doc: Document) => {
        // Only start polling if not already polling
        if (!pollingIntervalsRef.current.has(doc.id)) {
          // Create a fake file object for error messages
          const fakeFile = new File([], doc.name)
          startStatusPolling(doc.id, fakeFile)
        }
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load documents'
      setError(message)
    } finally {
      setIsLoadingDocuments(false)
    }
  }, [startStatusPolling])

  // Upload a single document
  const uploadDocument = useCallback(
    async (file: File) => {
      // Validate file
      const validation = validateFile(file)
      if (!validation.valid) {
        setError(validation.error || 'Invalid file')
        return
      }

      // Add to upload progress
      const progressEntry: ExtendedUploadProgress = {
        file,
        progress: 0,
        status: 'uploading',
      }

      setUploadProgress((prev) => [...prev, progressEntry])

      try {
        const result = await knowledgeBaseApi.uploadDocument(file, (progress) => {
          setUploadProgress((prev) =>
            prev.map((p) =>
              p.file === file
                ? { ...p, progress, status: progress === 100 ? 'processing' : 'uploading' }
                : p
            )
          )
        })

        const documentId = (result as { id: string; status?: string }).id
        const documentStatus = (result as { id: string; status?: string }).status

        // Update progress with document ID
        setUploadProgress((prev) =>
          prev.map((p) =>
            p.file === file
              ? {
                  ...p,
                  progress: 100,
                  documentId,
                  status: 'processing',
                  processingStatus: (documentStatus as ExtendedUploadProgress['processingStatus']) || 'pending',
                }
              : p
          )
        )

        // If status is pending or processing, start polling
        if (!documentStatus || documentStatus === 'pending' || documentStatus === 'processing') {
          startStatusPolling(documentId, file)
        } else if (documentStatus === 'ready') {
          // Already ready (shouldn't happen with async pipeline, but handle it)
          setUploadProgress((prev) =>
            prev.map((p) =>
              p.file === file
                ? { ...p, status: 'complete', processingStatus: 'ready' }
                : p
            )
          )
          await loadDocuments()
        } else if (documentStatus === 'failed') {
          // Already failed
          setUploadProgress((prev) =>
            prev.map((p) =>
              p.file === file
                ? { ...p, status: 'error', processingStatus: 'failed' }
                : p
            )
          )
        }

        // Refresh documents list to show new document (even in pending state)
        await loadDocumentsInternal()
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Upload failed'
        setUploadProgress((prev) =>
          prev.map((p) => (p.file === file ? { ...p, status: 'error', error: message } : p))
        )
        setError(message)
      }
    },
    [loadDocuments, loadDocumentsInternal, startStatusPolling]
  )

  // Upload multiple documents
  const uploadDocuments = useCallback(
    async (files: File[]) => {
      // Upload all files concurrently
      await Promise.all(files.map(uploadDocument))
    },
    [uploadDocument]
  )

  // Delete a document
  const deleteDocument = useCallback(async (id: string) => {
    setError(null)

    // Stop any polling for this document
    clearPollingInterval(id)
    setProcessingDocuments((prev) => prev.filter((docId) => docId !== id))

    try {
      await knowledgeBaseApi.deleteDocument(id)
      setDocuments((prev) => prev.filter((d) => d.id !== id))
      // Also remove from upload progress
      setUploadProgress((prev) => prev.filter((p) => p.documentId !== id))
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to delete document'
      setError(message)
      throw err
    }
  }, [clearPollingInterval])

  // Load summary
  const loadSummary = useCallback(async () => {
    setIsLoadingSummary(true)
    setError(null)

    try {
      const data = await knowledgeBaseApi.getSummary()
      setSummary(data.summary || null)
    } catch (err) {
      // Summary might not exist yet, which is okay
      const message = err instanceof Error ? err.message : 'Failed to load summary'
      if (!message.includes('not found')) {
        setError(message)
      }
    } finally {
      setIsLoadingSummary(false)
    }
  }, [])

  // Generate summary
  const generateSummary = useCallback(async () => {
    setIsGeneratingSummary(true)
    setError(null)

    try {
      const data = await knowledgeBaseApi.generateSummary()
      setSummary(data.summary)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate summary'
      setError(message)
      throw err
    } finally {
      setIsGeneratingSummary(false)
    }
  }, [])

  // Load custom instructions
  const loadInstructions = useCallback(async () => {
    setError(null)

    try {
      const data = await knowledgeBaseApi.getInstructions()
      setCustomInstructions(data.instructions || '')
    } catch (err) {
      // Instructions might not exist yet
      const message = err instanceof Error ? err.message : 'Failed to load instructions'
      if (!message.includes('not found')) {
        setError(message)
      }
    }
  }, [])

  // Save custom instructions
  const saveInstructions = useCallback(async (instructions: string) => {
    setIsSavingInstructions(true)
    setError(null)

    try {
      await knowledgeBaseApi.updateInstructions(instructions)
      setCustomInstructions(instructions)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save instructions'
      setError(message)
      throw err
    } finally {
      setIsSavingInstructions(false)
    }
  }, [])

  // Clear error
  const clearError = useCallback(() => {
    setError(null)
  }, [])

  // Clear upload progress (only clears completed/error items, keeps processing)
  const clearUploadProgress = useCallback(() => {
    setUploadProgress((prev) =>
      prev.filter(
        (p) =>
          p.status === 'uploading' ||
          p.status === 'processing' ||
          p.processingStatus === 'pending' ||
          p.processingStatus === 'processing'
      )
    )
  }, [])

  // Auto-load on mount
  useEffect(() => {
    if (autoLoad) {
      loadDocuments()
      loadSummary()
      loadInstructions()
    }
  }, [autoLoad, loadDocuments, loadSummary, loadInstructions])

  // Cleanup on unmount
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      clearAllPollingIntervals()
    }
  }, [clearAllPollingIntervals])

  return {
    // State
    documents,
    summary,
    customInstructions,
    isLoadingDocuments,
    isLoadingSummary,
    isSavingInstructions,
    isGeneratingSummary,
    uploadProgress,
    error,
    processingDocuments,

    // Actions
    loadDocuments,
    uploadDocument,
    uploadDocuments,
    deleteDocument,
    loadSummary,
    generateSummary,
    loadInstructions,
    saveInstructions,
    clearError,
    clearUploadProgress,
  }
}

export type { UseKnowledgeBaseReturn, ExtendedUploadProgress }
