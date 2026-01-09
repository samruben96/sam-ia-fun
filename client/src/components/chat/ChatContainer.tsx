import { useState, useCallback } from 'react'
import { ConversationSidebar } from './ConversationSidebar'
import { MessageList } from './MessageList'
import { ChatInput } from './ChatInput'
import { ChatAttachments } from './ChatAttachments'
import { useChat } from '@/hooks/useChat'
import { useChatAttachments } from '@/hooks/useChatAttachments'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Menu, ArrowLeft, AlertCircle, RefreshCw } from 'lucide-react'

interface ChatContainerProps {
  agentId?: string
  className?: string
  onBack?: () => void
  title?: string
}

/**
 * Main chat container with sidebar and chat area
 * Responsive design with collapsible sidebar on mobile
 */
export function ChatContainer({
  agentId,
  className,
  onBack,
  title = 'AI Assistant',
}: ChatContainerProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false)

  const {
    conversations,
    currentConversation,
    currentConversationId,
    messages,
    isStreaming,
    isLoadingConversations,
    isLoadingMessages,
    error,
    streamingContent,
    sendMessage,
    newConversation,
    selectConversation,
    deleteConversation,
    clearError,
    retry,
  } = useChat({ agentId })

  // Attachment management for current conversation
  const {
    attachments,
    isLoading: isLoadingAttachments,
    uploadProgress,
    pendingAttachments,
    error: attachmentError,
    uploadAttachment,
    deleteAttachment,
    addPendingAttachment,
    removePendingAttachment,
    uploadPendingAttachments,
    clearError: clearAttachmentError,
  } = useChatAttachments(currentConversationId)

  const handleToggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => !prev)
  }, [])

  const handleCloseSidebar = useCallback(() => {
    setSidebarOpen(false)
  }, [])

  const handleSelectConversation = useCallback(
    (id: string) => {
      selectConversation(id)
      setSidebarOpen(false) // Close sidebar on mobile after selection
    },
    [selectConversation]
  )

  const handleNewConversation = useCallback(() => {
    newConversation()
    setSidebarOpen(false)
  }, [newConversation])

  // Handle sending a message with optional attachments
  const handleSendMessage = useCallback(
    async (message: string, files?: File[]) => {
      // If there are pending attachments (either from files param or pendingAttachments),
      // upload them first, then send the message
      const filesToUpload = files || []

      if (filesToUpload.length > 0 && currentConversationId) {
        // Upload each file
        for (const file of filesToUpload) {
          await uploadAttachment(file)
        }
      }

      // If there are pending attachments from the hook, upload those too
      if (pendingAttachments.length > 0) {
        await uploadPendingAttachments()
      }

      // Send the message (can be empty if only attachments were sent)
      if (message.trim()) {
        await sendMessage(message)
      }
    },
    [currentConversationId, pendingAttachments, uploadAttachment, uploadPendingAttachments, sendMessage]
  )

  // Handle attachment add from ChatInput
  const handleAttachmentAdd = useCallback(
    (file: File): boolean => {
      return addPendingAttachment(file)
    },
    [addPendingAttachment]
  )

  // Handle attachment remove from ChatInput
  const handleAttachmentRemove = useCallback(
    (file: File) => {
      removePendingAttachment(file)
    },
    [removePendingAttachment]
  )

  return (
    <div className={cn('flex h-screen bg-background', className)}>
      {/* Sidebar */}
      <ConversationSidebar
        conversations={conversations}
        currentConversationId={currentConversation?.id || null}
        isLoading={isLoadingConversations}
        isOpen={sidebarOpen}
        onSelectConversation={handleSelectConversation}
        onNewConversation={handleNewConversation}
        onDeleteConversation={deleteConversation}
        onClose={handleCloseSidebar}
      />

      {/* Main chat area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <header className="flex items-center gap-2 px-4 py-3 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden h-9 w-9"
            onClick={handleToggleSidebar}
            aria-label="Toggle sidebar"
          >
            <Menu className="h-5 w-5" />
          </Button>

          {onBack && (
            <Button
              variant="ghost"
              size="icon"
              className="h-9 w-9"
              onClick={onBack}
              aria-label="Go back"
            >
              <ArrowLeft className="h-5 w-5" />
            </Button>
          )}

          <div className="flex-1 min-w-0">
            <h1 className="font-semibold text-foreground truncate">{title}</h1>
            {currentConversation && (
              <p className="text-xs text-muted-foreground truncate">
                {currentConversation.title || 'New conversation'}
              </p>
            )}
          </div>
        </header>

        {/* Error banner */}
        {(error || attachmentError) && (
          <div className="px-4 py-3 bg-destructive/10 border-b border-destructive/20">
            <div className="flex items-center gap-3 max-w-4xl mx-auto">
              <AlertCircle className="h-5 w-5 text-destructive shrink-0" />
              <p className="flex-1 text-sm text-destructive">
                {error || attachmentError}
              </p>
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    clearError()
                    clearAttachmentError()
                  }}
                  className="text-destructive hover:text-destructive"
                >
                  Dismiss
                </Button>
                {error && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={retry}
                    className="gap-1"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Retry
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Attachments header - shows when conversation has attachments */}
        {currentConversationId && attachments.length > 0 && (
          <ChatAttachments
            attachments={attachments}
            uploadProgress={uploadProgress}
            isLoading={isLoadingAttachments}
            error={attachmentError}
            onDelete={deleteAttachment}
            onClearError={clearAttachmentError}
            mode="header"
          />
        )}

        {/* Messages */}
        <MessageList
          messages={messages}
          streamingContent={streamingContent}
          isStreaming={isStreaming}
          className={cn(isLoadingMessages && 'opacity-50')}
          emptyStateMessage="Ask me anything about insurance, your policies, or any questions you might have. I'm here to help!"
        />

        {/* Input */}
        <ChatInput
          onSend={handleSendMessage}
          isStreaming={isStreaming}
          disabled={isLoadingMessages}
          placeholder={
            isStreaming
              ? 'Waiting for response...'
              : 'Ask a question or type a message...'
          }
          enableAttachments={true}
          pendingAttachments={pendingAttachments}
          onAttachmentAdd={handleAttachmentAdd}
          onAttachmentRemove={handleAttachmentRemove}
        />
      </div>
    </div>
  )
}
