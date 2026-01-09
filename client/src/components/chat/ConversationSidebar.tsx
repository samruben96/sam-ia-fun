import { memo, useState, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import {
  Plus,
  MessageSquare,
  Trash2,
  MoreVertical,
  X,
} from 'lucide-react'
import type { Conversation } from '@/types/chat'

interface ConversationSidebarProps {
  conversations: Conversation[]
  currentConversationId: string | null
  isLoading?: boolean
  isOpen?: boolean
  onSelectConversation: (id: string) => void
  onNewConversation: () => void
  onDeleteConversation: (id: string) => void
  onClose?: () => void
  className?: string
}

/**
 * Sidebar displaying conversation history with actions
 * Responsive design - slides in on mobile
 */
export const ConversationSidebar = memo(function ConversationSidebar({
  conversations,
  currentConversationId,
  isLoading = false,
  isOpen = true,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  onClose,
  className,
}: ConversationSidebarProps) {
  return (
    <>
      {/* Mobile overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 md:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          'fixed md:relative inset-y-0 left-0 z-50 md:z-auto',
          'w-72 bg-muted/50 border-r flex flex-col',
          'transform transition-transform duration-300 ease-in-out',
          'md:transform-none',
          isOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0',
          className
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b">
          <h2 className="font-semibold text-foreground">Conversations</h2>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              onClick={onNewConversation}
              aria-label="New conversation"
              className="h-8 w-8"
            >
              <Plus className="h-4 w-4" />
            </Button>
            {onClose && (
              <Button
                variant="ghost"
                size="icon"
                onClick={onClose}
                className="h-8 w-8 md:hidden"
                aria-label="Close sidebar"
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>

        {/* Conversation list */}
        <div className="flex-1 overflow-y-auto">
          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <Spinner className="h-6 w-6" />
            </div>
          ) : conversations.length === 0 ? (
            <EmptyConversations onNewConversation={onNewConversation} />
          ) : (
            <ul className="p-2 space-y-1">
              {conversations.map((conversation) => (
                <ConversationItem
                  key={conversation.id}
                  conversation={conversation}
                  isActive={conversation.id === currentConversationId}
                  onSelect={() => onSelectConversation(conversation.id)}
                  onDelete={() => onDeleteConversation(conversation.id)}
                />
              ))}
            </ul>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t">
          <Button
            variant="outline"
            className="w-full justify-start gap-2"
            onClick={onNewConversation}
          >
            <Plus className="h-4 w-4" />
            New Conversation
          </Button>
        </div>
      </aside>
    </>
  )
})

interface ConversationItemProps {
  conversation: Conversation
  isActive: boolean
  onSelect: () => void
  onDelete: () => void
}

const ConversationItem = memo(function ConversationItem({
  conversation,
  isActive,
  onSelect,
  onDelete,
}: ConversationItemProps) {
  const [showMenu, setShowMenu] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  const handleDelete = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation()
      setIsDeleting(true)
      try {
        await onDelete()
      } finally {
        setIsDeleting(false)
        setShowMenu(false)
      }
    },
    [onDelete]
  )

  const handleMenuToggle = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    setShowMenu((prev) => !prev)
  }, [])

  const formattedDate = new Date(conversation.updatedAt).toLocaleDateString(
    undefined,
    {
      month: 'short',
      day: 'numeric',
    }
  )

  return (
    <li className="relative group">
      <button
        onClick={onSelect}
        className={cn(
          'w-full text-left px-3 py-2.5 rounded-lg',
          'flex items-start gap-3 transition-colors',
          'hover:bg-accent',
          isActive && 'bg-accent'
        )}
      >
        <MessageSquare className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium truncate text-foreground">
            {conversation.title || 'New Conversation'}
          </p>
          {conversation.lastMessage && (
            <p className="text-xs text-muted-foreground truncate mt-0.5">
              {conversation.lastMessage}
            </p>
          )}
          <p className="text-xs text-muted-foreground mt-1">{formattedDate}</p>
        </div>
      </button>

      {/* Action menu button */}
      <button
        onClick={handleMenuToggle}
        className={cn(
          'absolute right-2 top-1/2 -translate-y-1/2',
          'p-1.5 rounded hover:bg-background',
          'opacity-0 group-hover:opacity-100 transition-opacity',
          showMenu && 'opacity-100'
        )}
        aria-label="Conversation options"
      >
        <MoreVertical className="h-4 w-4 text-muted-foreground" />
      </button>

      {/* Dropdown menu */}
      {showMenu && (
        <>
          <div
            className="fixed inset-0 z-10"
            onClick={() => setShowMenu(false)}
          />
          <div className="absolute right-0 top-full z-20 mt-1 w-36 rounded-md border bg-popover shadow-md">
            <button
              onClick={handleDelete}
              disabled={isDeleting}
              className={cn(
                'w-full flex items-center gap-2 px-3 py-2 text-sm',
                'text-destructive hover:bg-destructive/10 rounded-md',
                'transition-colors',
                isDeleting && 'opacity-50 cursor-not-allowed'
              )}
            >
              {isDeleting ? (
                <Spinner className="h-4 w-4" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              Delete
            </button>
          </div>
        </>
      )}
    </li>
  )
})

interface EmptyConversationsProps {
  onNewConversation: () => void
}

function EmptyConversations({ onNewConversation }: EmptyConversationsProps) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
      <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mb-4">
        <MessageSquare className="h-6 w-6 text-muted-foreground" />
      </div>
      <p className="text-sm text-muted-foreground mb-4">
        No conversations yet
      </p>
      <Button variant="outline" size="sm" onClick={onNewConversation}>
        <Plus className="h-4 w-4 mr-2" />
        Start a conversation
      </Button>
    </div>
  )
}
