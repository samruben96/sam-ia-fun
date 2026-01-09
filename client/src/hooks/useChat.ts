import { useEffect, useCallback, useRef } from 'react'
import { useChatStore } from '@/stores/chatStore'
import { shallow } from 'zustand/shallow'

interface UseChatOptions {
  agentId?: string
  autoLoadConversations?: boolean
}

/**
 * Custom hook for managing chat functionality
 * Integrates with the chat store and provides convenient methods
 */
export function useChat(options: UseChatOptions = {}) {
  const { agentId, autoLoadConversations = true } = options

  // Use individual selectors with shallow comparison to prevent unnecessary re-renders
  const conversations = useChatStore((s) => s.conversations)
  const currentConversationId = useChatStore((s) => s.currentConversationId)
  const currentAgentId = useChatStore((s) => s.currentAgentId)
  const messages = useChatStore((s) => s.messages)
  const isStreaming = useChatStore((s) => s.isStreaming)
  const isLoadingConversations = useChatStore((s) => s.isLoadingConversations)
  const isLoadingMessages = useChatStore((s) => s.isLoadingMessages)
  const error = useChatStore((s) => s.error)
  const streamingContent = useChatStore((s) => s.streamingContent)

  // Get actions - these don't change so we can group them
  const actions = useChatStore(
    (s) => ({
      loadConversations: s.loadConversations,
      selectConversation: s.selectConversation,
      createConversation: s.createConversation,
      deleteConversation: s.deleteConversation,
      sendMessage: s.sendMessage,
      setAgentId: s.setAgentId,
      setError: s.setError,
      reset: s.reset,
    }),
    shallow
  )

  const {
    loadConversations,
    selectConversation,
    createConversation,
    deleteConversation,
    sendMessage,
    setAgentId,
    setError,
    reset,
  } = actions

  // Track initialization to prevent duplicate calls
  const initializationRef = useRef<{
    agentId: string | null
    hasInitialized: boolean
  }>({ agentId: null, hasInitialized: false })

  // Consolidated effect to handle agent ID changes and conversation loading
  // This prevents race conditions from having two separate useEffects
  useEffect(() => {
    // Create abort controller for this effect instance
    const abortController = new AbortController()

    const initializeChat = async () => {
      if (!agentId) return

      // Check if we've already initialized with this agent ID
      if (
        initializationRef.current.agentId === agentId &&
        initializationRef.current.hasInitialized
      ) {
        return
      }

      // Update agent ID if different from current store value
      if (agentId !== currentAgentId) {
        setAgentId(agentId)
      }

      // Track that we're initializing with this agent
      initializationRef.current = { agentId, hasInitialized: true }

      // Load conversations if autoLoad is enabled
      if (autoLoadConversations) {
        try {
          // Check if aborted before making the call
          if (abortController.signal.aborted) return

          await loadConversations()
        } catch (error) {
          // Ignore abort errors
          if (error instanceof Error && error.name === 'AbortError') {
            return
          }
          console.error('Failed to load conversations:', error)
        }
      }
    }

    initializeChat()

    // Cleanup: abort any pending operations when dependencies change
    return () => {
      abortController.abort()
    }
  }, [agentId, autoLoadConversations, currentAgentId, setAgentId, loadConversations])

  // Reset initialization ref when agentId changes to a different value
  useEffect(() => {
    if (agentId !== initializationRef.current.agentId) {
      initializationRef.current = { agentId: agentId || null, hasInitialized: false }
    }
  }, [agentId])

  // Get current conversation object
  const currentConversation =
    conversations.find((c) => c.id === currentConversationId) || null

  // Handle sending a message
  const handleSendMessage = useCallback(
    async (content: string) => {
      if (!content.trim() || isStreaming) return
      await sendMessage(content.trim())
    },
    [sendMessage, isStreaming]
  )

  // Handle creating a new conversation
  const handleNewConversation = useCallback(() => {
    createConversation()
  }, [createConversation])

  // Handle selecting a conversation
  const handleSelectConversation = useCallback(
    async (id: string) => {
      if (id === currentConversationId) return
      await selectConversation(id)
    },
    [selectConversation, currentConversationId]
  )

  // Handle deleting a conversation
  const handleDeleteConversation = useCallback(
    async (id: string) => {
      await deleteConversation(id)
    },
    [deleteConversation]
  )

  // Clear error
  const clearError = useCallback(() => {
    setError(null)
  }, [setError])

  // Retry last failed action
  const retry = useCallback(() => {
    clearError()
    loadConversations()
  }, [clearError, loadConversations])

  return {
    // State
    conversations,
    currentConversation,
    currentConversationId,
    messages,
    isStreaming,
    isLoadingConversations,
    isLoadingMessages,
    error,
    streamingContent,

    // Computed
    hasMessages: messages.length > 0,
    hasConversations: conversations.length > 0,
    isLoading: isLoadingConversations || isLoadingMessages,
    canSendMessage: !isStreaming,

    // Actions
    sendMessage: handleSendMessage,
    newConversation: handleNewConversation,
    selectConversation: handleSelectConversation,
    deleteConversation: handleDeleteConversation,
    loadConversations,
    clearError,
    retry,
    reset,
  }
}

export type UseChatReturn = ReturnType<typeof useChat>
