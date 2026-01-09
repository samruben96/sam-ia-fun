import { useRef, useEffect, useCallback, memo } from 'react'
import { MessageBubble } from './MessageBubble'
import { StreamingIndicator } from './StreamingIndicator'
import { cn } from '@/lib/utils'
import type { Message } from '@/types/chat'
import { Bot } from 'lucide-react'

interface MessageListProps {
  messages: Message[]
  streamingContent?: string
  isStreaming?: boolean
  className?: string
  emptyStateMessage?: string
}

/**
 * Displays a list of chat messages with auto-scroll functionality
 * Handles streaming messages and shows a typing indicator
 */
export const MessageList = memo(function MessageList({
  messages,
  streamingContent = '',
  isStreaming = false,
  className,
  emptyStateMessage = 'Start a conversation by typing a message below.',
}: MessageListProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const isNearBottomRef = useRef(true)

  // Check if user is near the bottom of the scroll container
  const checkIsNearBottom = useCallback(() => {
    const container = containerRef.current
    if (!container) return true

    const threshold = 100 // pixels from bottom
    const { scrollTop, scrollHeight, clientHeight } = container
    return scrollHeight - scrollTop - clientHeight < threshold
  }, [])

  // Scroll to bottom smoothly
  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    bottomRef.current?.scrollIntoView({ behavior, block: 'end' })
  }, [])

  // Handle scroll events to track if user is near bottom
  const handleScroll = useCallback(() => {
    isNearBottomRef.current = checkIsNearBottom()
  }, [checkIsNearBottom])

  // Auto-scroll when new messages arrive or streaming content updates
  useEffect(() => {
    if (isNearBottomRef.current) {
      scrollToBottom()
    }
  }, [messages, streamingContent, scrollToBottom])

  // Scroll to bottom on initial render
  useEffect(() => {
    scrollToBottom('instant')
  }, [scrollToBottom])

  // Create streaming message object for display
  const streamingMessage: Message | null =
    isStreaming && streamingContent
      ? {
          id: 'streaming',
          conversationId: '',
          role: 'assistant',
          content: streamingContent,
          createdAt: new Date().toISOString(),
        }
      : null

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      className={cn(
        'flex-1 overflow-y-auto px-4 py-6 space-y-4',
        className
      )}
    >
      {messages.length === 0 && !isStreaming ? (
        <EmptyState message={emptyStateMessage} />
      ) : (
        <>
          {messages.map((message) => (
            <MessageBubble key={message.id} message={message} />
          ))}

          {/* Streaming message */}
          {streamingMessage && (
            <MessageBubble message={streamingMessage} isStreaming />
          )}

          {/* Typing indicator when streaming just started */}
          {isStreaming && !streamingContent && (
            <div className="flex gap-3 items-start">
              <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center">
                <Bot className="w-5 h-5 text-primary" />
              </div>
              <div className="bg-muted rounded-2xl rounded-bl-md px-4 py-3">
                <StreamingIndicator />
              </div>
            </div>
          )}
        </>
      )}

      {/* Invisible element to scroll to */}
      <div ref={bottomRef} aria-hidden="true" />
    </div>
  )
})

interface EmptyStateProps {
  message: string
}

function EmptyState({ message }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center h-full text-center px-4">
      <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mb-4">
        <Bot className="w-8 h-8 text-primary" />
      </div>
      <h3 className="text-lg font-semibold text-foreground mb-2">
        Your AI Assistant
      </h3>
      <p className="text-muted-foreground max-w-md">{message}</p>
    </div>
  )
}
