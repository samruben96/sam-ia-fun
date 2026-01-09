import { useState, useEffect, useRef, useCallback } from 'react'
import { knowledgeBaseApi } from '@/lib/api'
import type { DocumentStatus } from '@/types/document'

/**
 * Response type for document status API
 */
export interface DocumentStatusResponse {
  status: DocumentStatus
  error_message?: string
  chunk_count?: number
}

interface UseDocumentStatusOptions {
  /**
   * Polling interval in milliseconds (default: 2000ms)
   */
  pollInterval?: number
  /**
   * Maximum number of poll retries (default: 60 = 2 minutes at 2s interval)
   */
  maxRetries?: number
  /**
   * Whether to start polling automatically (default: true)
   */
  autoStart?: boolean
  /**
   * Callback when status changes to 'ready'
   */
  onReady?: (response: DocumentStatusResponse) => void
  /**
   * Callback when status changes to 'error'
   */
  onError?: (error: string) => void
}

interface UseDocumentStatusReturn {
  /** Current document status */
  status: DocumentStatus | null
  /** Error message if processing failed */
  errorMessage: string | null
  /** Number of chunks created (available when ready) */
  chunkCount: number | null
  /** Whether polling is currently active */
  isPolling: boolean
  /** Number of poll attempts made */
  retryCount: number
  /** Start polling manually */
  startPolling: () => void
  /** Stop polling manually */
  stopPolling: () => void
  /** Reset the hook state */
  reset: () => void
}

/**
 * Hook for polling document processing status
 *
 * Polls the document status endpoint every 2 seconds (configurable) while
 * the document is in 'pending' or 'processing' state. Stops automatically
 * when status becomes 'ready' or 'error', or when max retries are reached.
 *
 * @param documentId - The document ID to poll status for (null to disable)
 * @param options - Configuration options
 * @returns Status information and control functions
 *
 * @example
 * ```tsx
 * const { status, errorMessage, isPolling } = useDocumentStatus(docId, {
 *   onReady: () => refreshDocuments(),
 *   onError: (error) => showToast(error),
 * });
 *
 * if (isPolling) return <Spinner />;
 * if (status === 'error') return <Error message={errorMessage} />;
 * if (status === 'ready') return <Success />;
 * ```
 */
export function useDocumentStatus(
  documentId: string | null,
  options: UseDocumentStatusOptions = {}
): UseDocumentStatusReturn {
  const {
    pollInterval = 2000,
    maxRetries = 60,
    autoStart = true,
    onReady,
    onError,
  } = options

  // State
  const [status, setStatus] = useState<DocumentStatus | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [chunkCount, setChunkCount] = useState<number | null>(null)
  const [isPolling, setIsPolling] = useState(false)
  const [retryCount, setRetryCount] = useState(0)

  // Refs for stable callback access and cleanup
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const isMountedRef = useRef(true)
  const onReadyRef = useRef(onReady)
  const onErrorRef = useRef(onError)

  // Keep callback refs current
  useEffect(() => {
    onReadyRef.current = onReady
    onErrorRef.current = onError
  }, [onReady, onError])

  // Cleanup interval
  const clearPollingInterval = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current)
      intervalRef.current = null
    }
  }, [])

  // Stop polling
  const stopPolling = useCallback(() => {
    clearPollingInterval()
    setIsPolling(false)
  }, [clearPollingInterval])

  // Reset hook state
  const reset = useCallback(() => {
    stopPolling()
    setStatus(null)
    setErrorMessage(null)
    setChunkCount(null)
    setRetryCount(0)
  }, [stopPolling])

  // Poll function
  const pollStatus = useCallback(async () => {
    if (!documentId || !isMountedRef.current) return

    try {
      const response = await knowledgeBaseApi.getDocumentStatus(documentId)

      // Check if component is still mounted
      if (!isMountedRef.current) return

      setStatus(response.status)

      if (response.status === 'ready') {
        setChunkCount(response.chunk_count ?? null)
        stopPolling()
        onReadyRef.current?.(response)
      } else if (response.status === 'failed') {
        const message = response.error_message || 'Document processing failed'
        setErrorMessage(message)
        stopPolling()
        onErrorRef.current?.(message)
      } else {
        // Still pending or processing, increment retry count
        setRetryCount((prev) => {
          const newCount = prev + 1
          if (newCount >= maxRetries) {
            stopPolling()
            const timeoutError = 'Document processing timed out'
            setErrorMessage(timeoutError)
            onErrorRef.current?.(timeoutError)
          }
          return newCount
        })
      }
    } catch (err) {
      // Network error - don't stop polling, just log and continue
      console.warn('Failed to poll document status:', err)
      setRetryCount((prev) => {
        const newCount = prev + 1
        if (newCount >= maxRetries) {
          stopPolling()
          const networkError = 'Failed to check document status'
          setErrorMessage(networkError)
          onErrorRef.current?.(networkError)
        }
        return newCount
      })
    }
  }, [documentId, maxRetries, stopPolling])

  // Start polling
  const startPolling = useCallback(() => {
    if (!documentId || isPolling) return

    setIsPolling(true)
    setRetryCount(0)
    setErrorMessage(null)

    // Poll immediately
    pollStatus()

    // Set up interval
    intervalRef.current = setInterval(pollStatus, pollInterval)
  }, [documentId, isPolling, pollInterval, pollStatus])

  // Auto-start polling when documentId changes
  useEffect(() => {
    if (documentId && autoStart) {
      // Reset state for new document
      setStatus(null)
      setErrorMessage(null)
      setChunkCount(null)
      setRetryCount(0)

      // Start polling
      startPolling()
    }

    return () => {
      clearPollingInterval()
    }
  }, [documentId, autoStart, startPolling, clearPollingInterval])

  // Track mounted state
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      clearPollingInterval()
    }
  }, [clearPollingInterval])

  return {
    status,
    errorMessage,
    chunkCount,
    isPolling,
    retryCount,
    startPolling,
    stopPolling,
    reset,
  }
}

/**
 * Hook for tracking multiple document statuses simultaneously
 *
 * @param documentIds - Array of document IDs to track
 * @param options - Configuration options
 * @returns Map of document ID to status info
 *
 * @example
 * ```tsx
 * const statuses = useMultipleDocumentStatus(
 *   uploadedDocs.map(d => d.id),
 *   { onAllReady: () => refreshList() }
 * );
 *
 * uploadedDocs.map(doc => (
 *   <DocItem key={doc.id} status={statuses.get(doc.id)?.status} />
 * ));
 * ```
 */
export function useMultipleDocumentStatus(
  documentIds: string[],
  options: UseDocumentStatusOptions & {
    /** Callback when all documents are ready */
    onAllReady?: () => void
  } = {}
): Map<string, DocumentStatusResponse> {
  const { onAllReady, ...statusOptions } = options
  const [statuses, setStatuses] = useState<Map<string, DocumentStatusResponse>>(new Map())
  const onAllReadyRef = useRef(onAllReady)

  useEffect(() => {
    onAllReadyRef.current = onAllReady
  }, [onAllReady])

  // Track completion
  useEffect(() => {
    if (documentIds.length === 0) return

    const allReady = documentIds.every((id) => {
      const status = statuses.get(id)
      return status?.status === 'ready' || status?.status === 'failed'
    })

    if (allReady && statuses.size === documentIds.length) {
      onAllReadyRef.current?.()
    }
  }, [documentIds, statuses])

  // Set up polling for each document
  useEffect(() => {
    if (documentIds.length === 0) {
      setStatuses(new Map())
      return
    }

    const intervals: ReturnType<typeof setInterval>[] = []
    let retries: Record<string, number> = {}

    const pollDocument = async (id: string) => {
      try {
        const response = await knowledgeBaseApi.getDocumentStatus(id)
        setStatuses((prev) => new Map(prev).set(id, response))

        if (response.status === 'ready' || response.status === 'failed') {
          // Stop polling this document
          const index = documentIds.indexOf(id)
          if (index >= 0 && intervals[index]) {
            clearInterval(intervals[index])
          }
        }
      } catch (err) {
        retries[id] = (retries[id] || 0) + 1
        if (retries[id] >= (statusOptions.maxRetries || 60)) {
          setStatuses((prev) =>
            new Map(prev).set(id, {
              status: 'failed',
              error_message: 'Failed to check status',
            })
          )
          const index = documentIds.indexOf(id)
          if (index >= 0 && intervals[index]) {
            clearInterval(intervals[index])
          }
        }
      }
    }

    // Start polling each document
    documentIds.forEach((id, index) => {
      // Poll immediately
      pollDocument(id)
      // Set up interval
      intervals[index] = setInterval(
        () => pollDocument(id),
        statusOptions.pollInterval || 2000
      )
    })

    return () => {
      intervals.forEach((interval) => clearInterval(interval))
    }
  }, [documentIds.join(','), statusOptions.pollInterval, statusOptions.maxRetries])

  return statuses
}

export type { UseDocumentStatusReturn, UseDocumentStatusOptions }
