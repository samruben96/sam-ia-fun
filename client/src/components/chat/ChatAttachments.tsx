import { useMemo } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'
import {
  type Document,
  type DocumentUploadProgress,
  formatFileSize,
} from '@/types/document'
import {
  FileText,
  File,
  FileType,
  Trash2,
  CheckCircle,
  AlertCircle,
  Loader2,
  Clock,
  Paperclip,
  X,
} from 'lucide-react'

/**
 * Get icon for file type
 */
function getFileIcon(fileType: string) {
  switch (fileType) {
    case 'pdf':
      return <FileText className="h-4 w-4 text-red-500" />
    case 'docx':
      return <File className="h-4 w-4 text-blue-500" />
    case 'md':
      return <FileType className="h-4 w-4 text-gray-500" />
    default:
      return <FileText className="h-4 w-4 text-gray-500" />
  }
}

/**
 * Get status icon for document
 */
function getStatusIcon(status: Document['status']) {
  switch (status) {
    case 'pending':
      return <Clock className="h-3 w-3 text-muted-foreground" />
    case 'processing':
      return <Loader2 className="h-3 w-3 animate-spin text-primary" />
    case 'ready':
      return <CheckCircle className="h-3 w-3 text-green-500" />
    case 'failed':
      return <AlertCircle className="h-3 w-3 text-destructive" />
  }
}

interface ChatAttachmentItemProps {
  document: Document
  onDelete?: (id: string) => void
  compact?: boolean
}

/**
 * Individual attachment item display
 */
function ChatAttachmentItem({
  document,
  onDelete,
  compact = false,
}: ChatAttachmentItemProps) {
  return (
    <div
      className={cn(
        'flex items-center gap-2 rounded-lg border bg-card p-2',
        compact && 'p-1.5'
      )}
    >
      {getFileIcon(document.file_type)}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          <span
            className={cn(
              'truncate font-medium',
              compact ? 'text-xs' : 'text-sm'
            )}
          >
            {document.name}
          </span>
          {getStatusIcon(document.status)}
        </div>
        {!compact && (
          <p className="text-xs text-muted-foreground">
            {formatFileSize(document.file_size)}
          </p>
        )}
      </div>
      {onDelete && document.status !== 'processing' && (
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            'text-muted-foreground hover:text-destructive shrink-0',
            compact ? 'h-6 w-6' : 'h-7 w-7'
          )}
          onClick={() => onDelete(document.id)}
        >
          <Trash2 className={compact ? 'h-3 w-3' : 'h-4 w-4'} />
        </Button>
      )}
    </div>
  )
}

interface UploadProgressItemProps {
  upload: DocumentUploadProgress
  compact?: boolean
}

/**
 * Upload progress item display
 */
function UploadProgressItem({ upload, compact = false }: UploadProgressItemProps) {
  const isError = upload.status === 'error'
  const isComplete = upload.status === 'complete'
  const isProcessing = upload.status === 'processing'

  return (
    <div
      className={cn(
        'flex items-center gap-2 rounded-lg border p-2',
        isError && 'border-destructive/50 bg-destructive/5',
        compact && 'p-1.5'
      )}
    >
      {isError ? (
        <AlertCircle className="h-4 w-4 text-destructive shrink-0" />
      ) : isComplete ? (
        <CheckCircle className="h-4 w-4 text-green-500 shrink-0" />
      ) : (
        <Loader2 className="h-4 w-4 animate-spin text-primary shrink-0" />
      )}
      <div className="min-w-0 flex-1">
        <p className={cn('truncate', compact ? 'text-xs' : 'text-sm')}>
          {upload.file.name}
        </p>
        {!isComplete && !isError && (
          <Progress
            value={upload.progress}
            className={cn('mt-1', compact ? 'h-1' : 'h-1.5')}
          />
        )}
        {isError && upload.error && (
          <p className="text-xs text-destructive">{upload.error}</p>
        )}
        {isProcessing && (
          <p className="text-xs text-muted-foreground">Processing...</p>
        )}
      </div>
    </div>
  )
}

interface ChatAttachmentsProps {
  attachments: Document[]
  uploadProgress?: DocumentUploadProgress[]
  isLoading?: boolean
  error?: string | null
  onDelete?: (id: string) => void
  onClearError?: () => void
  className?: string
  /** Display mode: 'sidebar' for full panel, 'header' for compact inline */
  mode?: 'sidebar' | 'header'
  /** Title override */
  title?: string
}

/**
 * Chat attachments panel component
 * Displays all attachments in the current conversation
 * Can be used as a sidebar panel or compact header
 */
export function ChatAttachments({
  attachments,
  uploadProgress = [],
  isLoading = false,
  error,
  onDelete,
  onClearError,
  className,
  mode = 'sidebar',
  title = 'Attachments',
}: ChatAttachmentsProps) {
  const isCompact = mode === 'header'

  // Group attachments by status
  const { ready, processing, pending, failed } = useMemo(() => {
    return {
      ready: attachments.filter((a) => a.status === 'ready'),
      processing: attachments.filter((a) => a.status === 'processing'),
      pending: attachments.filter((a) => a.status === 'pending'),
      failed: attachments.filter((a) => a.status === 'failed'),
    }
  }, [attachments])

  // Active uploads
  const activeUploads = uploadProgress.filter(
    (p) => p.status === 'uploading' || p.status === 'processing'
  )

  const hasContent =
    attachments.length > 0 || activeUploads.length > 0 || error

  if (!hasContent && !isLoading) {
    if (mode === 'header') {
      return null // Don't show header if no attachments
    }

    return (
      <div className={cn('p-4', className)}>
        <div className="flex items-center gap-2 mb-4">
          <Paperclip className="h-4 w-4 text-muted-foreground" />
          <h3 className="font-medium text-sm">{title}</h3>
        </div>
        <div className="text-center py-6 text-muted-foreground">
          <Paperclip className="h-8 w-8 mx-auto mb-2 opacity-50" />
          <p className="text-sm">No attachments yet</p>
          <p className="text-xs">
            Attach documents to enhance AI responses in this chat
          </p>
        </div>
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className={cn('p-4', className)}>
        <div className="flex items-center justify-center py-8">
          <Spinner size="md" />
        </div>
      </div>
    )
  }

  // Compact header mode
  if (isCompact) {
    return (
      <div
        className={cn(
          'flex items-center gap-2 overflow-x-auto py-2 px-4 bg-muted/30 border-b',
          className
        )}
      >
        <Badge variant="secondary" className="shrink-0">
          <Paperclip className="h-3 w-3 mr-1" />
          {attachments.length}
        </Badge>

        {/* Show ready attachments inline */}
        {ready.slice(0, 3).map((doc) => (
          <div
            key={doc.id}
            className="flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-xs shrink-0"
          >
            {getFileIcon(doc.file_type)}
            <span className="max-w-[100px] truncate">{doc.name}</span>
          </div>
        ))}

        {ready.length > 3 && (
          <span className="text-xs text-muted-foreground shrink-0">
            +{ready.length - 3} more
          </span>
        )}

        {/* Show processing indicator */}
        {(processing.length > 0 || activeUploads.length > 0) && (
          <div className="flex items-center gap-1 text-xs text-primary shrink-0">
            <Loader2 className="h-3 w-3 animate-spin" />
            Processing...
          </div>
        )}
      </div>
    )
  }

  // Full sidebar mode
  return (
    <div className={cn('p-4 space-y-4', className)}>
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Paperclip className="h-4 w-4 text-muted-foreground" />
          <h3 className="font-medium text-sm">{title}</h3>
          <Badge variant="secondary" className="text-xs">
            {attachments.length}
          </Badge>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="flex items-center justify-between rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <span className="truncate">{error}</span>
          {onClearError && (
            <Button
              variant="ghost"
              size="icon"
              className="h-5 w-5 shrink-0"
              onClick={onClearError}
            >
              <X className="h-3 w-3" />
            </Button>
          )}
        </div>
      )}

      {/* Active Uploads */}
      {activeUploads.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
            Uploading
          </p>
          {activeUploads.map((upload, index) => (
            <UploadProgressItem key={index} upload={upload} />
          ))}
        </div>
      )}

      {/* Processing */}
      {processing.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
            Processing
          </p>
          {processing.map((doc) => (
            <ChatAttachmentItem key={doc.id} document={doc} />
          ))}
        </div>
      )}

      {/* Ready */}
      {ready.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
            Ready
          </p>
          {ready.map((doc) => (
            <ChatAttachmentItem key={doc.id} document={doc} onDelete={onDelete} />
          ))}
        </div>
      )}

      {/* Pending */}
      {pending.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
            Pending
          </p>
          {pending.map((doc) => (
            <ChatAttachmentItem key={doc.id} document={doc} onDelete={onDelete} />
          ))}
        </div>
      )}

      {/* Failed */}
      {failed.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-destructive uppercase tracking-wide">
            Failed
          </p>
          {failed.map((doc) => (
            <ChatAttachmentItem key={doc.id} document={doc} onDelete={onDelete} />
          ))}
        </div>
      )}
    </div>
  )
}

interface AttachmentMessageProps {
  document: Document
  className?: string
}

/**
 * Attachment display for within chat messages
 * Shows the attachment with its processing status
 */
export function AttachmentMessage({ document, className }: AttachmentMessageProps) {
  const isProcessing = document.status === 'processing' || document.status === 'pending'
  const isReady = document.status === 'ready'
  const isFailed = document.status === 'failed'

  return (
    <div
      className={cn(
        'flex items-center gap-3 rounded-lg border p-3 max-w-sm',
        isFailed && 'border-destructive/50 bg-destructive/5',
        className
      )}
    >
      {getFileIcon(document.file_type)}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{document.name}</p>
        <p className="text-xs text-muted-foreground">
          {formatFileSize(document.file_size)}
        </p>
      </div>
      <div className="flex items-center gap-1.5 text-xs">
        {isProcessing && (
          <>
            <Loader2 className="h-3 w-3 animate-spin text-primary" />
            <span className="text-muted-foreground">Analyzing...</span>
          </>
        )}
        {isReady && (
          <>
            <CheckCircle className="h-3 w-3 text-green-500" />
            <span className="text-green-600">Ready</span>
          </>
        )}
        {isFailed && (
          <>
            <AlertCircle className="h-3 w-3 text-destructive" />
            <span className="text-destructive">Failed</span>
          </>
        )}
      </div>
    </div>
  )
}
