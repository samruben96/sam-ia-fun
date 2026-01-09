import {
  useState,
  useRef,
  useEffect,
  useCallback,
  type KeyboardEvent,
  type ChangeEvent,
} from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Send, Loader2, Paperclip, X, FileText, File, FileType } from 'lucide-react'
import {
  validateFile,
  formatFileSize,
  ACCEPTED_MIME_TYPES,
  ACCEPTED_FILE_EXTENSIONS,
} from '@/types/document'

interface PendingAttachment {
  file: File
  id: string
}

interface ChatInputProps {
  onSend: (message: string, attachments?: File[]) => void
  isStreaming?: boolean
  disabled?: boolean
  placeholder?: string
  maxLength?: number
  className?: string
  /** Enable attachment functionality */
  enableAttachments?: boolean
  /** Pending attachments from parent (for controlled mode) */
  pendingAttachments?: File[]
  /** Callback when attachment is added */
  onAttachmentAdd?: (file: File) => boolean
  /** Callback when attachment is removed */
  onAttachmentRemove?: (file: File) => void
}

const MIN_ROWS = 1
const MAX_ROWS = 6
const LINE_HEIGHT = 24 // approximate line height in pixels

/**
 * Get icon for file based on extension
 */
function getFileIcon(filename: string) {
  const ext = filename.toLowerCase().split('.').pop()
  switch (ext) {
    case 'pdf':
      return <FileText className="h-3 w-3 text-red-500" />
    case 'docx':
      return <File className="h-3 w-3 text-blue-500" />
    case 'md':
      return <FileType className="h-3 w-3 text-gray-500" />
    default:
      return <FileText className="h-3 w-3 text-gray-500" />
  }
}

/**
 * Auto-growing textarea input for chat messages
 * Supports Enter to send, Shift+Enter for newline
 * Optionally supports file attachments
 */
export function ChatInput({
  onSend,
  isStreaming = false,
  disabled = false,
  placeholder = 'Type your message...',
  maxLength = 4000,
  className,
  enableAttachments = false,
  pendingAttachments: externalPendingAttachments,
  onAttachmentAdd,
  onAttachmentRemove,
}: ChatInputProps) {
  const [value, setValue] = useState('')
  const [internalAttachments, setInternalAttachments] = useState<PendingAttachment[]>([])
  const [attachmentError, setAttachmentError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Use external attachments if provided, otherwise use internal state
  const isControlled = externalPendingAttachments !== undefined
  const pendingAttachments = isControlled
    ? externalPendingAttachments.map((file, i) => ({ file, id: `${file.name}-${i}` }))
    : internalAttachments

  // Auto-resize textarea based on content
  const adjustHeight = useCallback(() => {
    const textarea = textareaRef.current
    if (!textarea) return

    // Reset height to auto to get the correct scrollHeight
    textarea.style.height = 'auto'

    // Calculate new height
    const newHeight = Math.min(
      Math.max(textarea.scrollHeight, MIN_ROWS * LINE_HEIGHT),
      MAX_ROWS * LINE_HEIGHT
    )

    textarea.style.height = `${newHeight}px`
  }, [])

  // Adjust height when value changes
  useEffect(() => {
    adjustHeight()
  }, [value, adjustHeight])

  // Focus textarea on mount
  useEffect(() => {
    textareaRef.current?.focus()
  }, [])

  // Clear attachment error after 3 seconds
  useEffect(() => {
    if (attachmentError) {
      const timer = setTimeout(() => setAttachmentError(null), 3000)
      return () => clearTimeout(timer)
    }
  }, [attachmentError])

  const handleChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const newValue = e.target.value
    if (newValue.length <= maxLength) {
      setValue(newValue)
    }
  }

  const handleSend = useCallback(() => {
    const trimmedValue = value.trim()
    const hasAttachments = pendingAttachments.length > 0

    // Can send if there's a message OR attachments
    if ((!trimmedValue && !hasAttachments) || isStreaming || disabled) return

    const files = pendingAttachments.map((a) => a.file)
    onSend(trimmedValue, files.length > 0 ? files : undefined)
    setValue('')

    // Clear internal attachments if not controlled
    if (!isControlled) {
      setInternalAttachments([])
    }

    // Reset textarea height after sending
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
    }

    // Refocus textarea
    setTimeout(() => {
      textareaRef.current?.focus()
    }, 0)
  }, [value, pendingAttachments, isStreaming, disabled, onSend, isControlled])

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter to send, Shift+Enter for newline
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const handleAttachmentClick = () => {
    fileInputRef.current?.click()
  }

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files || files.length === 0) return

    for (const file of Array.from(files)) {
      const validation = validateFile(file)
      if (!validation.valid) {
        setAttachmentError(validation.error || 'Invalid file')
        continue
      }

      if (isControlled && onAttachmentAdd) {
        // Controlled mode - let parent handle it
        const success = onAttachmentAdd(file)
        if (!success) {
          setAttachmentError('Failed to add attachment')
        }
      } else {
        // Uncontrolled mode - manage internally
        setInternalAttachments((prev) => {
          // Don't add duplicates
          if (prev.some((a) => a.file.name === file.name && a.file.size === file.size)) {
            return prev
          }
          return [...prev, { file, id: `${file.name}-${Date.now()}` }]
        })
      }
    }

    // Reset input so the same file can be selected again
    e.target.value = ''
  }

  const handleRemoveAttachment = (attachment: PendingAttachment) => {
    if (isControlled && onAttachmentRemove) {
      onAttachmentRemove(attachment.file)
    } else {
      setInternalAttachments((prev) => prev.filter((a) => a.id !== attachment.id))
    }
  }

  const isOverLimit = value.length > maxLength * 0.9
  const hasAttachments = pendingAttachments.length > 0
  const canSend = (value.trim().length > 0 || hasAttachments) && !isStreaming && !disabled

  return (
    <div className={cn('border-t bg-background p-4', className)}>
      <div className="max-w-4xl mx-auto space-y-2">
        {/* Attachment Error */}
        {attachmentError && (
          <div className="flex items-center justify-between rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {attachmentError}
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              onClick={() => setAttachmentError(null)}
            >
              <X className="h-3 w-3" />
            </Button>
          </div>
        )}

        {/* Pending Attachments */}
        {hasAttachments && (
          <div className="flex flex-wrap gap-2">
            {pendingAttachments.map((attachment) => (
              <div
                key={attachment.id}
                className="flex items-center gap-2 rounded-lg border bg-muted/50 px-3 py-1.5"
              >
                {getFileIcon(attachment.file.name)}
                <span className="max-w-[150px] truncate text-sm">
                  {attachment.file.name}
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatFileSize(attachment.file.size)}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-5 w-5 text-muted-foreground hover:text-destructive"
                  onClick={() => handleRemoveAttachment(attachment)}
                >
                  <X className="h-3 w-3" />
                </Button>
              </div>
            ))}
          </div>
        )}

        {/* Input Area */}
        <div className="flex items-end gap-2">
          {/* Attachment Button */}
          {enableAttachments && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPTED_MIME_TYPES}
                multiple
                onChange={handleFileChange}
                className="hidden"
                aria-label="Attach files"
              />
              <Button
                variant="ghost"
                size="icon"
                className="h-12 w-12 rounded-xl shrink-0"
                onClick={handleAttachmentClick}
                disabled={disabled || isStreaming}
                aria-label="Attach document"
                title={`Attach files (${ACCEPTED_FILE_EXTENSIONS.join(', ')})`}
              >
                <Paperclip className="h-5 w-5" />
              </Button>
            </>
          )}

          <div className="relative flex-1">
            <textarea
              ref={textareaRef}
              value={value}
              onChange={handleChange}
              onKeyDown={handleKeyDown}
              placeholder={placeholder}
              disabled={disabled || isStreaming}
              rows={MIN_ROWS}
              className={cn(
                'w-full resize-none rounded-xl border border-input bg-background px-4 py-3 pr-12',
                'text-sm ring-offset-background placeholder:text-muted-foreground',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                'disabled:cursor-not-allowed disabled:opacity-50',
                'transition-all duration-200'
              )}
              style={{
                minHeight: `${MIN_ROWS * LINE_HEIGHT + 24}px`,
                maxHeight: `${MAX_ROWS * LINE_HEIGHT + 24}px`,
              }}
              aria-label="Chat message input"
            />

            {/* Character count indicator */}
            {isOverLimit && (
              <span
                className={cn(
                  'absolute right-14 bottom-3 text-xs',
                  value.length >= maxLength
                    ? 'text-destructive'
                    : 'text-muted-foreground'
                )}
              >
                {value.length}/{maxLength}
              </span>
            )}
          </div>

          <Button
            onClick={handleSend}
            disabled={!canSend}
            size="icon"
            className="h-12 w-12 rounded-xl shrink-0"
            aria-label="Send message"
          >
            {isStreaming ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Send className="h-5 w-5" />
            )}
          </Button>
        </div>

        {/* Helper text */}
        <p className="text-xs text-muted-foreground text-center">
          Press Enter to send, Shift+Enter for a new line
          {enableAttachments && ' | Click paperclip to attach files'}
        </p>
      </div>
    </div>
  )
}
