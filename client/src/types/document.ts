/**
 * Document and Knowledge Base type definitions for the RAG pipeline
 */

export type DocumentFileType = 'pdf' | 'docx' | 'txt' | 'md'
export type DocumentType = 'knowledge_base' | 'chat_attachment'
export type DocumentStatus = 'pending' | 'processing' | 'ready' | 'failed'

export interface Document {
  id: string
  name: string
  file_type: DocumentFileType
  file_size: number
  document_type: DocumentType
  status: DocumentStatus
  error_message?: string
  conversation_id?: string
  agent_id: string
  created_at: string
  updated_at: string
}

export interface KnowledgeSummary {
  specializations: string[]
  company_info: string
  key_topics: string[]
  generated_at: string
}

export interface DocumentUploadProgress {
  file: File
  progress: number
  status: 'uploading' | 'processing' | 'complete' | 'error'
  error?: string
  documentId?: string
}

export interface KnowledgeBaseState {
  documents: Document[]
  summary: KnowledgeSummary | null
  customInstructions: string
  isLoadingDocuments: boolean
  isLoadingSummary: boolean
  isSavingInstructions: boolean
  uploadProgress: DocumentUploadProgress[]
  error: string | null
}

export interface ChatAttachmentsState {
  attachments: Document[]
  isLoading: boolean
  uploadProgress: DocumentUploadProgress[]
  error: string | null
}

// File size limits
export const MAX_FILE_SIZE_MB = 10
export const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024

// Accepted file types for upload
export const ACCEPTED_FILE_TYPES: Record<string, DocumentFileType[]> = {
  'application/pdf': ['pdf'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
  'text/plain': ['txt'],
  'text/markdown': ['md'],
}

export const ACCEPTED_FILE_EXTENSIONS = ['.pdf', '.docx', '.txt', '.md']

export const ACCEPTED_MIME_TYPES = Object.keys(ACCEPTED_FILE_TYPES).join(',')

/**
 * Get file type from MIME type
 */
export function getFileTypeFromMime(mimeType: string): DocumentFileType | null {
  const types = ACCEPTED_FILE_TYPES[mimeType]
  return types?.[0] ?? null
}

/**
 * Get file type from file extension
 */
export function getFileTypeFromExtension(filename: string): DocumentFileType | null {
  const ext = filename.toLowerCase().split('.').pop()
  if (!ext) return null

  const validExtensions: Record<string, DocumentFileType> = {
    pdf: 'pdf',
    docx: 'docx',
    txt: 'txt',
    md: 'md',
  }

  return validExtensions[ext] ?? null
}

/**
 * Format file size for display
 */
export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 Bytes'

  const k = 1024
  const sizes = ['Bytes', 'KB', 'MB', 'GB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))

  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
}

/**
 * Validate file for upload
 */
export function validateFile(file: File): { valid: boolean; error?: string } {
  // Check file size
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      valid: false,
      error: `File size exceeds ${MAX_FILE_SIZE_MB}MB limit`,
    }
  }

  // Check file type
  const fileType = getFileTypeFromMime(file.type) ?? getFileTypeFromExtension(file.name)
  if (!fileType) {
    return {
      valid: false,
      error: `Unsupported file type. Accepted: ${ACCEPTED_FILE_EXTENSIONS.join(', ')}`,
    }
  }

  return { valid: true }
}
