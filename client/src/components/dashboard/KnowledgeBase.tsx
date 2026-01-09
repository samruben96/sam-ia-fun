import { useState, useCallback } from 'react'
import { useDropzone } from 'react-dropzone'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { cn } from '@/lib/utils'
import { useKnowledgeBase } from '@/hooks/useKnowledgeBase'
import {
  type Document,
  type DocumentStatus,
  formatFileSize,
  ACCEPTED_FILE_EXTENSIONS,
  MAX_FILE_SIZE_MB,
} from '@/types/document'
import {
  Upload,
  FileText,
  File,
  FileType,
  Trash2,
  RefreshCw,
  Sparkles,
  Clock,
  CheckCircle,
  AlertCircle,
  Loader2,
  X,
  Save,
} from 'lucide-react'

const MAX_INSTRUCTIONS_LENGTH = 2000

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
 * Get status badge variant and text
 */
function getStatusBadge(status: DocumentStatus) {
  switch (status) {
    case 'pending':
      return { variant: 'outline' as const, text: 'Pending', icon: Clock }
    case 'processing':
      return { variant: 'secondary' as const, text: 'Processing', icon: Loader2 }
    case 'ready':
      return { variant: 'default' as const, text: 'Ready', icon: CheckCircle }
    case 'failed':
      return { variant: 'destructive' as const, text: 'Failed', icon: AlertCircle }
  }
}

/**
 * Format date for display
 */
function formatDate(dateString: string) {
  const date = new Date(dateString)
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

interface KnowledgeBaseProps {
  className?: string
}

/**
 * Knowledge Base settings component for managing documents, summary, and custom instructions
 */
export function KnowledgeBase({ className }: KnowledgeBaseProps) {
  const {
    documents,
    summary,
    customInstructions,
    isLoadingDocuments,
    isLoadingSummary,
    isSavingInstructions,
    isGeneratingSummary,
    uploadProgress,
    error,
    uploadDocuments,
    deleteDocument,
    generateSummary,
    saveInstructions,
    clearError,
    clearUploadProgress,
  } = useKnowledgeBase()

  // Local state for instructions editing
  const [localInstructions, setLocalInstructions] = useState(customInstructions)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const [documentToDelete, setDocumentToDelete] = useState<Document | null>(null)

  // Handle file drop
  const onDrop = useCallback(
    (acceptedFiles: File[]) => {
      if (acceptedFiles.length > 0) {
        uploadDocuments(acceptedFiles)
      }
    },
    [uploadDocuments]
  )

  // Setup dropzone
  const { getRootProps, getInputProps, isDragActive, isDragReject } = useDropzone({
    onDrop,
    accept: {
      'application/pdf': ['.pdf'],
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
      'text/plain': ['.txt'],
      'text/markdown': ['.md'],
    },
    maxSize: MAX_FILE_SIZE_MB * 1024 * 1024,
    multiple: true,
  })

  // Handle instructions change
  const handleInstructionsChange = (value: string) => {
    if (value.length <= MAX_INSTRUCTIONS_LENGTH) {
      setLocalInstructions(value)
      setHasUnsavedChanges(value !== customInstructions)
    }
  }

  // Handle save instructions
  const handleSaveInstructions = async () => {
    try {
      await saveInstructions(localInstructions)
      setHasUnsavedChanges(false)
    } catch {
      // Error is handled by the hook
    }
  }

  // Handle delete document
  const handleDeleteDocument = async () => {
    if (documentToDelete) {
      try {
        await deleteDocument(documentToDelete.id)
        setDocumentToDelete(null)
      } catch {
        // Error is handled by the hook
      }
    }
  }

  // Active uploads
  const activeUploads = uploadProgress.filter(
    (p) => p.status === 'uploading' || p.status === 'processing'
  )

  // Completed/failed uploads (for clearing)
  const completedUploads = uploadProgress.filter(
    (p) => p.status === 'complete' || p.status === 'error'
  )

  return (
    <div className={cn('space-y-6', className)}>
      {/* Error Banner */}
      {error && (
        <div className="flex items-center justify-between rounded-lg border border-destructive/50 bg-destructive/10 p-4">
          <div className="flex items-center gap-2 text-sm text-destructive">
            <AlertCircle className="h-4 w-4" />
            {error}
          </div>
          <Button variant="ghost" size="sm" onClick={clearError}>
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Document Upload Section */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Upload className="h-5 w-5" />
            Document Upload
          </CardTitle>
          <CardDescription>
            Upload documents to enhance your AI assistant's knowledge base.
            Supported formats: {ACCEPTED_FILE_EXTENSIONS.join(', ')} (Max {MAX_FILE_SIZE_MB}MB)
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Dropzone */}
          <div
            {...getRootProps()}
            className={cn(
              'cursor-pointer rounded-lg border-2 border-dashed p-8 text-center transition-colors',
              isDragActive && !isDragReject && 'border-primary bg-primary/5',
              isDragReject && 'border-destructive bg-destructive/5',
              !isDragActive && 'border-muted-foreground/25 hover:border-primary/50'
            )}
          >
            <input {...getInputProps()} />
            <Upload
              className={cn(
                'mx-auto mb-4 h-10 w-10',
                isDragActive && !isDragReject && 'text-primary',
                isDragReject && 'text-destructive',
                !isDragActive && 'text-muted-foreground'
              )}
            />
            {isDragActive && !isDragReject ? (
              <p className="text-sm text-primary">Drop files here...</p>
            ) : isDragReject ? (
              <p className="text-sm text-destructive">Some files are not supported</p>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  Drag and drop files here, or click to select
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {ACCEPTED_FILE_EXTENSIONS.join(', ')} up to {MAX_FILE_SIZE_MB}MB
                </p>
              </>
            )}
          </div>

          {/* Upload Progress */}
          {activeUploads.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium">Uploading...</p>
              {activeUploads.map((upload, index) => (
                <div key={index} className="flex items-center gap-3 rounded-lg border p-3">
                  <FileText className="h-4 w-4 text-muted-foreground" />
                  <div className="flex-1 min-w-0">
                    <p className="truncate text-sm">{upload.file.name}</p>
                    <Progress value={upload.progress} className="mt-1 h-1" />
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {upload.status === 'processing' ? 'Processing...' : `${upload.progress}%`}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Completed uploads (with clear button) */}
          {completedUploads.length > 0 && (
            <div className="flex items-center justify-between">
              <p className="text-sm text-muted-foreground">
                {completedUploads.filter((u) => u.status === 'complete').length} uploaded,{' '}
                {completedUploads.filter((u) => u.status === 'error').length} failed
              </p>
              <Button variant="ghost" size="sm" onClick={clearUploadProgress}>
                Clear
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Document List Section */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5" />
            Your Documents
          </CardTitle>
          <CardDescription>
            {documents.length} document{documents.length !== 1 ? 's' : ''} in your knowledge base
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoadingDocuments ? (
            <div className="flex items-center justify-center py-8">
              <Spinner size="lg" />
            </div>
          ) : documents.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">
              <FileText className="mx-auto mb-2 h-8 w-8 opacity-50" />
              <p>No documents uploaded yet</p>
              <p className="text-sm">Upload documents to enhance your AI's knowledge</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead className="w-[100px]">Type</TableHead>
                  <TableHead className="w-[100px]">Size</TableHead>
                  <TableHead className="w-[120px]">Date</TableHead>
                  <TableHead className="w-[100px]">Status</TableHead>
                  <TableHead className="w-[60px]"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {documents.map((doc) => {
                  const statusInfo = getStatusBadge(doc.status)
                  const StatusIcon = statusInfo.icon

                  return (
                    <TableRow key={doc.id}>
                      <TableCell className="font-medium">
                        <div className="flex items-center gap-2">
                          {getFileIcon(doc.file_type)}
                          <span className="truncate max-w-[200px]">{doc.name}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <span className="uppercase text-xs text-muted-foreground">
                          {doc.file_type}
                        </span>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {formatFileSize(doc.file_size)}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {formatDate(doc.created_at)}
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusInfo.variant} className="gap-1">
                          <StatusIcon
                            className={cn(
                              'h-3 w-3',
                              doc.status === 'processing' && 'animate-spin'
                            )}
                          />
                          {statusInfo.text}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-destructive"
                              onClick={() => setDocumentToDelete(doc)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Delete Document</AlertDialogTitle>
                              <AlertDialogDescription>
                                Are you sure you want to delete "{doc.name}"? This action cannot
                                be undone and will remove all associated embeddings.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel onClick={() => setDocumentToDelete(null)}>
                                Cancel
                              </AlertDialogCancel>
                              <AlertDialogAction
                                onClick={handleDeleteDocument}
                                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                              >
                                Delete
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* AI Knowledge Summary Section */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="h-5 w-5" />
                AI Knowledge Summary
              </CardTitle>
              <CardDescription>
                Auto-generated summary of your knowledge base content
              </CardDescription>
            </div>
            <Button
              onClick={generateSummary}
              disabled={isGeneratingSummary || documents.length === 0}
              variant="outline"
            >
              {isGeneratingSummary ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Generating...
                </>
              ) : summary ? (
                <>
                  <RefreshCw className="mr-2 h-4 w-4" />
                  Refresh
                </>
              ) : (
                <>
                  <Sparkles className="mr-2 h-4 w-4" />
                  Generate
                </>
              )}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {isLoadingSummary ? (
            <div className="flex items-center justify-center py-8">
              <Spinner size="lg" />
            </div>
          ) : !summary ? (
            <div className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">
              <Sparkles className="mx-auto mb-2 h-8 w-8 opacity-50" />
              <p>No summary generated yet</p>
              <p className="text-sm">
                Upload documents and click "Generate" to create an AI summary
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Specializations */}
              {summary.specializations.length > 0 && (
                <div>
                  <h4 className="mb-2 text-sm font-medium">Specializations</h4>
                  <div className="flex flex-wrap gap-2">
                    {summary.specializations.map((spec, index) => (
                      <Badge key={index} variant="secondary">
                        {spec}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {/* Company Info */}
              {summary.company_info && (
                <div>
                  <h4 className="mb-2 text-sm font-medium">Company Information</h4>
                  <p className="text-sm text-muted-foreground">{summary.company_info}</p>
                </div>
              )}

              {/* Key Topics */}
              {summary.key_topics.length > 0 && (
                <div>
                  <h4 className="mb-2 text-sm font-medium">Key Topics</h4>
                  <ul className="list-inside list-disc space-y-1 text-sm text-muted-foreground">
                    {summary.key_topics.map((topic, index) => (
                      <li key={index}>{topic}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Last Updated */}
              <p className="text-xs text-muted-foreground">
                Last updated: {formatDate(summary.generated_at)}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Custom Instructions Section */}
      <Card>
        <CardHeader>
          <CardTitle>Custom Instructions</CardTitle>
          <CardDescription>
            Provide specific instructions for how your AI assistant should behave and respond
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="relative">
            <Textarea
              value={localInstructions}
              onChange={(e) => handleInstructionsChange(e.target.value)}
              placeholder="Example: Always be friendly and professional. When discussing insurance products, emphasize the benefits and explain terms clearly. If asked about pricing, recommend scheduling a consultation..."
              className="min-h-[150px] resize-y"
            />
            <div className="absolute bottom-2 right-2 text-xs text-muted-foreground">
              {localInstructions.length}/{MAX_INSTRUCTIONS_LENGTH}
            </div>
          </div>

          <div className="flex items-center justify-between">
            <p className="text-sm text-muted-foreground">
              {hasUnsavedChanges && (
                <span className="text-amber-500">You have unsaved changes</span>
              )}
            </p>
            <Button
              onClick={handleSaveInstructions}
              disabled={!hasUnsavedChanges || isSavingInstructions}
            >
              {isSavingInstructions ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="mr-2 h-4 w-4" />
                  Save Instructions
                </>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
