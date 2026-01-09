import { useState, useCallback, useEffect, useRef } from 'react'
import { attachmentsApi } from '@/lib/api'
import {
  type Document,
  type DocumentUploadProgress,
  validateFile,
} from '@/types/document'

interface UseChatAttachmentsOptions {
  autoLoad?: boolean
}

/**
 * Extended upload progress that includes document processing status
 */
interface ExtendedAttachmentProgress extends DocumentUploadProgress {
  /** Document status from the async processing pipeline */
  processingStatus?: 'pending' | 'processing' | 'ready' | 'failed'
  /** Error message from processing */
  processingError?: string
  /** Number of chunks created */
  chunkCount?: number
}

interface UseChatAttachmentsReturn {
  // State
  attachments: Document[]
  isLoading: boolean
  uploadProgress: ExtendedAttachmentProgress[]
  pendingAttachments: File[]
  error: string | null
  /** Attachments currently being processed by AI extraction */
  processingAttachments: string[]

  // Actions
  loadAttachments: () => Promise<void>
  uploadAttachment: (file: File) => Promise<Document | null>
  deleteAttachment: (id: string) => Promise<void>
  addPendingAttachment: (file: File) => boolean
  removePendingAttachment: (file: File) => void
  clearPendingAttachments: () => void
  uploadPendingAttachments: () => Promise<Document[]>
  clearError: () => void
  clearUploadProgress: () => void
}

/** Polling interval for document status (ms) */
const POLL_INTERVAL = 2000
/** Maximum poll retries before timeout (60 * 2s = 2 minutes) */
const MAX_POLL_RETRIES = 60

/**
 * Hook for managing chat attachments for a specific conversation
 * with async document processing status polling
 */
export function useChatAttachments(
  conversationId: string | null,
  options: UseChatAttachmentsOptions = {}
): UseChatAttachmentsReturn {
  const { autoLoad = true } = options

  // State
  const [attachments, setAttachments] = useState<Document[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<ExtendedAttachmentProgress[]>([])
  const [pendingAttachments, setPendingAttachments] = useState<File[]>([])
  const [error, setError] = useState<string | null>(null)
  const [processingAttachments, setProcessingAttachments] = useState<string[]>([])

  // Track previous conversationId to detect changes
  const prevConversationIdRef = useRef<string | null>(null)

  // Track load request ID to prevent stale data from race conditions
  const loadRequestIdRef = useRef(0)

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

  // Internal refresh attachments (doesn't set loading state)
  const refreshAttachmentsInternal = useCallback(async () => {
    if (!conversationId || !isMountedRef.current) return

    try {
      const data = await attachmentsApi.getAttachments(conversationId)
      if (isMountedRef.current) {
        setAttachments(data.documents || [])
      }
    } catch (err) {
      // Silent fail for internal refresh
      console.warn('Failed to refresh attachments:', err)
    }
  }, [conversationId])

  // Poll attachment status
  const pollAttachmentStatus = useCallback(
    async (documentId: string, file: File) => {
      if (!isMountedRef.current) return

      const retries = pollRetriesRef.current.get(documentId) || 0

      try {
        const response = await attachmentsApi.getAttachmentStatus(documentId)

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
          // Processing complete - stop polling and refresh attachments
          clearPollingInterval(documentId)
          setProcessingAttachments((prev) => prev.filter((id) => id !== documentId))
          // Refresh the attachments list to get updated data
          await refreshAttachmentsInternal()
        } else if (response.status === 'failed') {
          // Processing failed - stop polling
          clearPollingInterval(documentId)
          setProcessingAttachments((prev) => prev.filter((id) => id !== documentId))
          setError(`Attachment "${file.name}" processing failed: ${response.error_message}`)
        } else {
          // Still processing - check retry count
          const newRetries = retries + 1
          pollRetriesRef.current.set(documentId, newRetries)

          if (newRetries >= MAX_POLL_RETRIES) {
            // Timeout - stop polling
            clearPollingInterval(documentId)
            setProcessingAttachments((prev) => prev.filter((id) => id !== documentId))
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
            setError(`Attachment "${file.name}" processing timed out`)
          }
        }
      } catch (err) {
        // Network error - increment retry and continue
        const newRetries = retries + 1
        pollRetriesRef.current.set(documentId, newRetries)

        if (newRetries >= MAX_POLL_RETRIES) {
          clearPollingInterval(documentId)
          setProcessingAttachments((prev) => prev.filter((id) => id !== documentId))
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
    [clearPollingInterval, refreshAttachmentsInternal]
  )

  // Start polling for an attachment
  const startStatusPolling = useCallback(
    (documentId: string, file: File) => {
      // Clear any existing polling for this document
      clearPollingInterval(documentId)

      // Track as processing
      setProcessingAttachments((prev) => [...prev.filter((id) => id !== documentId), documentId])

      // Poll immediately
      pollAttachmentStatus(documentId, file)

      // Set up interval
      const interval = setInterval(() => pollAttachmentStatus(documentId, file), POLL_INTERVAL)
      pollingIntervalsRef.current.set(documentId, interval)
    },
    [clearPollingInterval, pollAttachmentStatus]
  )

  // Load attachments for the conversation with race condition protection
  const loadAttachments = useCallback(async () => {
    if (!conversationId) {
      setAttachments([])
      return
    }

    // Increment request ID to track this specific request
    const requestId = ++loadRequestIdRef.current

    setIsLoading(true)
    setError(null)

    try {
      const data = await attachmentsApi.getAttachments(conversationId)

      // Check if this is still the current request (prevents stale data)
      if (requestId !== loadRequestIdRef.current) {
        return // Stale request, ignore results
      }

      setAttachments(data.documents || [])

      // Check for any attachments that are still processing and start polling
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
      // Check if still current request before updating error state
      if (requestId !== loadRequestIdRef.current) {
        return // Stale request, ignore error
      }

      const message = err instanceof Error ? err.message : 'Failed to load attachments'
      setError(message)
    } finally {
      // Only update loading state if this is still the current request
      if (requestId === loadRequestIdRef.current) {
        setIsLoading(false)
      }
    }
  }, [conversationId, startStatusPolling])

  // Upload a single attachment
  const uploadAttachment = useCallback(
    async (file: File): Promise<Document | null> => {
      if (!conversationId) {
        setError('No conversation selected')
        return null
      }

      // Validate file
      const validation = validateFile(file)
      if (!validation.valid) {
        setError(validation.error || 'Invalid file')
        return null
      }

      // Add to upload progress
      const progressEntry: ExtendedAttachmentProgress = {
        file,
        progress: 0,
        status: 'uploading',
      }

      setUploadProgress((prev) => [...prev, progressEntry])

      try {
        const result = await attachmentsApi.uploadAttachment(
          conversationId,
          file,
          (progress) => {
            setUploadProgress((prev) =>
              prev.map((p) =>
                p.file === file
                  ? {
                      ...p,
                      progress,
                      status: progress === 100 ? 'processing' : 'uploading',
                    }
                  : p
              )
            )
          }
        )

        const document = result as Document
        const documentStatus = document.status

        // Update progress with document ID and initial status
        setUploadProgress((prev) =>
          prev.map((p) =>
            p.file === file
              ? {
                  ...p,
                  progress: 100,
                  documentId: document.id,
                  status: 'processing',
                  processingStatus: documentStatus || 'pending',
                }
              : p
          )
        )

        // Add to attachments list immediately (even in pending state)
        setAttachments((prev) => [...prev, document])

        // If status is pending or processing, start polling
        if (!documentStatus || documentStatus === 'pending' || documentStatus === 'processing') {
          startStatusPolling(document.id, file)
        } else if (documentStatus === 'ready') {
          // Already ready (shouldn't happen with async pipeline, but handle it)
          setUploadProgress((prev) =>
            prev.map((p) =>
              p.file === file
                ? { ...p, status: 'complete', processingStatus: 'ready' }
                : p
            )
          )
        } else if (documentStatus === 'failed') {
          // Already failed
          setUploadProgress((prev) =>
            prev.map((p) =>
              p.file === file
                ? {
                    ...p,
                    status: 'error',
                    processingStatus: 'failed',
                    error: document.error_message,
                  }
                : p
            )
          )
        }

        return document
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Upload failed'
        setUploadProgress((prev) =>
          prev.map((p) =>
            p.file === file ? { ...p, status: 'error', error: message } : p
          )
        )
        setError(message)
        return null
      }
    },
    [conversationId, startStatusPolling]
  )

  // Delete an attachment
  const deleteAttachment = useCallback(async (id: string) => {
    setError(null)

    // Stop any polling for this attachment
    clearPollingInterval(id)
    setProcessingAttachments((prev) => prev.filter((docId) => docId !== id))

    try {
      await attachmentsApi.deleteAttachment(id)
      setAttachments((prev) => prev.filter((a) => a.id !== id))
      // Also remove from upload progress
      setUploadProgress((prev) => prev.filter((p) => p.documentId !== id))
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to delete attachment'
      setError(message)
      throw err
    }
  }, [clearPollingInterval])

  // Add a pending attachment (for before message is sent)
  const addPendingAttachment = useCallback((file: File): boolean => {
    const validation = validateFile(file)
    if (!validation.valid) {
      setError(validation.error || 'Invalid file')
      return false
    }

    setPendingAttachments((prev) => {
      // Don't add duplicates
      if (prev.some((f) => f.name === file.name && f.size === file.size)) {
        return prev
      }
      return [...prev, file]
    })

    return true
  }, [])

  // Remove a pending attachment
  const removePendingAttachment = useCallback((file: File) => {
    setPendingAttachments((prev) =>
      prev.filter((f) => f.name !== file.name || f.size !== file.size)
    )
  }, [])

  // Clear all pending attachments
  const clearPendingAttachments = useCallback(() => {
    setPendingAttachments([])
  }, [])

  // Upload all pending attachments
  const uploadPendingAttachments = useCallback(async (): Promise<Document[]> => {
    if (!conversationId || pendingAttachments.length === 0) {
      return []
    }

    const uploadedDocs: Document[] = []

    for (const file of pendingAttachments) {
      const doc = await uploadAttachment(file)
      if (doc) {
        uploadedDocs.push(doc)
      }
    }

    // Clear pending after upload
    clearPendingAttachments()

    return uploadedDocs
  }, [conversationId, pendingAttachments, uploadAttachment, clearPendingAttachments])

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

  // Auto-load when conversationId changes with proper cleanup
  useEffect(() => {
    if (conversationId !== prevConversationIdRef.current) {
      prevConversationIdRef.current = conversationId

      // Clear state immediately when conversation changes
      setAttachments([])
      setUploadProgress([])
      setPendingAttachments([])
      setError(null)
      setProcessingAttachments([])

      // Clear all polling intervals from previous conversation
      clearAllPollingIntervals()

      // Reset the request ID to invalidate any pending requests
      // This ensures that if a previous loadAttachments() is still in flight,
      // its results will be ignored when it completes
      loadRequestIdRef.current++

      // Load attachments for new conversation
      if (autoLoad && conversationId) {
        loadAttachments()
      }
    }
  }, [autoLoad, conversationId, loadAttachments, clearAllPollingIntervals])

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
    attachments,
    isLoading,
    uploadProgress,
    pendingAttachments,
    error,
    processingAttachments,

    // Actions
    loadAttachments,
    uploadAttachment,
    deleteAttachment,
    addPendingAttachment,
    removePendingAttachment,
    clearPendingAttachments,
    uploadPendingAttachments,
    clearError,
    clearUploadProgress,
  }
}

export type { UseChatAttachmentsReturn, ExtendedAttachmentProgress }
