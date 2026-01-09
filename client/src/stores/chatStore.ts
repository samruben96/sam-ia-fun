import { create } from 'zustand'
import { devtools } from 'zustand/middleware'
import type { ChatStore, Message, Conversation } from '@/types/chat'
import { chatApi } from '@/lib/api'

const generateTempId = () => `temp-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`

const initialState = {
  conversations: [] as Conversation[],
  currentConversationId: null as string | null,
  currentAgentId: null as string | null,
  messages: [] as Message[],
  isStreaming: false,
  isLoadingConversations: false,
  isLoadingMessages: false,
  error: null as string | null,
  streamingContent: '',
  abortController: null as AbortController | null,
}

export const useChatStore = create<ChatStore>()(
  devtools(
    (set, get) => ({
      ...initialState,

      loadConversations: async () => {
        set({ isLoadingConversations: true, error: null })
        try {
          // Don't pass agentId - backend uses authenticated user's agentId from JWT
          const data = await chatApi.getConversations()
          set({ conversations: data.data || data.conversations || [], isLoadingConversations: false })
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Failed to load conversations'
          set({ error: message, isLoadingConversations: false })
        }
      },

      selectConversation: async (id: string | null) => {
        if (id === null) {
          set({ currentConversationId: null, messages: [], streamingContent: '' })
          return
        }

        set({ currentConversationId: id, isLoadingMessages: true, error: null })
        try {
          const data = await chatApi.getConversation(id)
          set({
            messages: data.messages || [],
            isLoadingMessages: false,
          })
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Failed to load messages'
          set({ error: message, isLoadingMessages: false })
        }
      },

      createConversation: () => {
        set({
          currentConversationId: null,
          messages: [],
          streamingContent: '',
          error: null,
        })
      },

      deleteConversation: async (id: string) => {
        const { conversations, currentConversationId } = get()
        try {
          await chatApi.deleteConversation(id)
          const updatedConversations = conversations.filter((c) => c.id !== id)
          set({
            conversations: updatedConversations,
            ...(currentConversationId === id
              ? { currentConversationId: null, messages: [] }
              : {}),
          })
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Failed to delete conversation'
          set({ error: message })
        }
      },

      sendMessage: async (content: string) => {
        const { currentConversationId, currentAgentId, messages, conversations, abortController: existingController } = get()

        // Cancel any existing streaming request
        if (existingController) {
          existingController.abort()
        }

        // Create new AbortController for this request
        const controller = new AbortController()

        // Create user message immediately for optimistic UI
        const userMessage: Message = {
          id: generateTempId(),
          conversationId: currentConversationId || '',
          role: 'user',
          content,
          createdAt: new Date().toISOString(),
        }

        set({
          messages: [...messages, userMessage],
          isStreaming: true,
          streamingContent: '',
          error: null,
          abortController: controller,
        })

        try {
          const { conversationId: newConversationId } = await chatApi.sendMessage(
            currentConversationId,
            content,
            (chunk) => {
              // Append streaming content
              const { streamingContent } = get()
              set({ streamingContent: streamingContent + chunk })
            },
            currentAgentId || undefined,
            controller.signal // Pass the abort signal
          )

          // Finalize the streaming message
          const { streamingContent, messages: currentMessages } = get()

          const assistantMessage: Message = {
            id: generateTempId(),
            conversationId: newConversationId,
            role: 'assistant',
            content: streamingContent,
            createdAt: new Date().toISOString(),
          }

          // Update conversation ID if this was a new conversation
          let updatedConversations = conversations
          if (!currentConversationId && newConversationId) {
            // Add new conversation to the list
            const newConversation: Conversation = {
              id: newConversationId,
              title: content.slice(0, 50) + (content.length > 50 ? '...' : ''),
              agentId: '', // Will be populated from server
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              lastMessage: streamingContent.slice(0, 100),
            }
            updatedConversations = [newConversation, ...conversations]
          } else if (currentConversationId) {
            // Update existing conversation's lastMessage
            updatedConversations = conversations.map((c) =>
              c.id === currentConversationId
                ? {
                    ...c,
                    lastMessage: streamingContent.slice(0, 100),
                    updatedAt: new Date().toISOString(),
                  }
                : c
            )
          }

          // Update user message with correct conversation ID
          const updatedMessages = currentMessages.map((m) =>
            m.id === userMessage.id ? { ...m, conversationId: newConversationId } : m
          )

          set({
            messages: [...updatedMessages, assistantMessage],
            currentConversationId: newConversationId,
            conversations: updatedConversations,
            isStreaming: false,
            streamingContent: '',
            abortController: null,
          })
        } catch (error) {
          // Check if this was an intentional abort (user cancelled)
          if (error instanceof Error && error.name === 'AbortError') {
            // Request was cancelled by user, not an error condition
            // Keep any partial streaming content but mark as not streaming
            set({
              isStreaming: false,
              abortController: null,
            })
            return
          }

          const message = error instanceof Error ? error.message : 'Failed to send message'
          set({
            error: message,
            isStreaming: false,
            streamingContent: '',
            abortController: null,
          })
        }
      },

      appendStreamingContent: (content: string) => {
        const { streamingContent } = get()
        set({ streamingContent: streamingContent + content })
      },

      finalizeStreamingMessage: (conversationId: string) => {
        const { streamingContent, messages } = get()

        if (!streamingContent) return

        const assistantMessage: Message = {
          id: generateTempId(),
          conversationId,
          role: 'assistant',
          content: streamingContent,
          createdAt: new Date().toISOString(),
        }

        set({
          messages: [...messages, assistantMessage],
          streamingContent: '',
          isStreaming: false,
        })
      },

      setAgentId: (agentId: string | null) => {
        set({ currentAgentId: agentId })
      },

      setIsStreaming: (isStreaming: boolean) => {
        set({ isStreaming })
      },

      setError: (error: string | null) => {
        set({ error })
      },

      clearMessages: () => {
        set({ messages: [], streamingContent: '' })
      },

      /**
       * Cancel the current streaming request
       */
      cancelStream: () => {
        const { abortController } = get()
        if (abortController) {
          abortController.abort()
          set({
            abortController: null,
            isStreaming: false,
          })
        }
      },

      reset: () => {
        // Cancel any in-flight request before resetting
        const { abortController } = get()
        if (abortController) {
          abortController.abort()
        }
        set(initialState)
      },
    }),
    { name: 'chat-store' }
  )
)
