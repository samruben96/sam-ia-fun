// Re-export chat types
export type {
  Message as ChatMessage,
  Conversation as ChatConversation,
  StreamChunk,
  ChatState,
  ChatActions,
  ChatStore,
} from './chat'

// Re-export document types (for RAG pipeline)
export type {
  Document as RagDocument,
  DocumentFileType,
  DocumentType,
  DocumentStatus,
  KnowledgeSummary,
  DocumentUploadProgress,
  KnowledgeBaseState,
  ChatAttachmentsState,
} from './document'

export {
  MAX_FILE_SIZE_MB,
  MAX_FILE_SIZE_BYTES,
  ACCEPTED_FILE_TYPES,
  ACCEPTED_FILE_EXTENSIONS,
  ACCEPTED_MIME_TYPES,
  getFileTypeFromMime,
  getFileTypeFromExtension,
  formatFileSize,
  validateFile,
} from './document'

// Re-export database types with aliases to avoid conflicts
export type { Database } from './database'
export type {
  Agency,
  Agent,
  Conversation as DbConversation,
  Message as DbMessage,
  Document as DbDocument,
  DocumentChunk,
  KnowledgeBase as DbKnowledgeBase,
  CallLog,
} from './database'
