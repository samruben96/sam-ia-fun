# Document Processing Architecture

This document describes the document processing pipeline for the IA Near Me platform, including the memory optimization fixes and Supabase Edge Function integration.

## Overview

The document processing pipeline handles:
1. **File Upload** - PDF, DOCX, TXT, MD files
2. **Text Extraction** - Convert documents to plain text
3. **Chunking** - Split text into semantic chunks (2000 chars, 200 overlap)
4. **Embedding** - Generate OpenAI embeddings (text-embedding-3-small, 1536 dimensions)
5. **Storage** - Store chunks with embeddings in Supabase (pgvector)

## Processing Modes

### Local Processing (Default)

Documents are processed directly in the Node.js Express server.

**Pros:**
- Simple setup
- No external dependencies beyond Poppler
- Easy debugging

**Cons:**
- Shares memory with Express server
- Large documents can impact server performance
- No automatic scaling

### Edge Function Processing (Optional)

Documents are processed in isolated Supabase Edge Function containers.

**Enable with:**
```env
USE_EDGE_FUNCTION_PROCESSING=true
```

**Pros:**
- Isolated memory per document
- Automatic scaling
- Failure isolation
- No Poppler dependency

**Cons:**
- Requires Supabase Edge Function deployment
- Slightly harder to debug
- Additional configuration needed

## File Structure

```
server/
├── src/
│   ├── services/
│   │   ├── documents.ts      # Main document processing logic
│   │   └── rag.ts            # RAG retrieval and embeddings
│   └── routes/
│       └── context.ts        # Document upload endpoints

supabase/
└── functions/
    └── process-document/
        └── index.ts          # Edge Function for document processing
```

## Key Functions

### documents.ts

| Function | Description |
|----------|-------------|
| `processDocument(id, buffer, type)` | Main processing pipeline |
| `extractText(buffer, type)` | Extract text from PDF/DOCX/TXT |
| `cleanTextLight(text)` | O(n) text normalization |
| `chunkTextRecursiveGenerator(text)` | Memory-efficient chunking |
| `processBatch(id, chunks, total)` | Batch embedding + DB insert |
| `triggerEdgeFunctionProcessing(id, path, type)` | Trigger Edge Function |
| `isEdgeFunctionProcessingEnabled()` | Check if Edge Function mode |

### rag.ts

| Function | Description |
|----------|-------------|
| `generateEmbedding(text)` | Single text embedding |
| `generateEmbeddings(texts)` | Batch text embeddings |
| `searchDocuments(query, agentId)` | Vector similarity search |
| `getRelevantContext(query, agentId)` | RAG context retrieval |

## Memory Optimization

### Problem: O(n²) String Concatenation

The original `cleanTextLight()` function used string concatenation in a loop:

```typescript
// BEFORE - O(n²) memory usage
let result = ''
for (char of text) {
  result += char  // Creates new string each time!
}
```

For a 16KB document (16,811 chars), this allocates:
- 1 + 2 + 3 + ... + 16,811 = **141 million characters**
- Creates ~141MB of garbage for a tiny file
- Causes 4GB heap overflow

### Solution: O(n) Array Pattern

```typescript
// AFTER - O(n) memory usage
const result: string[] = []
for (char of text) {
  result.push(char)  // O(1) amortized
}
return result.join('')  // Single allocation
```

Memory usage:
- 16KB document: ~134KB (was 141MB)
- 100KB document: ~800KB (was 5GB crash)

### Batch Size Reduction

Reduced from 5 to 3 chunks per batch for ~40% less peak memory.

## Configuration

### Environment Variables

```env
# Required
SUPABASE_URL=https://oncdgvdokmbjhofhtdfq.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
OPENAI_API_KEY=sk-your-openai-key

# Optional
USE_EDGE_FUNCTION_PROCESSING=true  # Enable Edge Function mode
```

### Chunk Configuration

```typescript
const CHUNK_CONFIG = {
  targetSize: 2000,  // Target chunk size in characters
  minSize: 500,      // Minimum chunk size
  maxSize: 4000,     // Maximum chunk size
  overlap: 200,      // Overlap between chunks
}
```

### File Size Limits

| File Type | Max Size |
|-----------|----------|
| PDF | 5MB |
| DOCX | 10MB |
| TXT/MD | 10MB |

## Database Schema

### documents Table

```sql
CREATE TABLE documents (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  agent_id UUID REFERENCES agents(id),
  agency_id UUID REFERENCES agencies(id),
  name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  file_type TEXT NOT NULL,
  file_size INTEGER,
  chunk_count INTEGER,
  status TEXT DEFAULT 'pending',  -- pending, processing, ready, error
  error_message TEXT,
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
```

### document_chunks Table

```sql
CREATE TABLE document_chunks (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  document_id UUID REFERENCES documents(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  embedding VECTOR(1536),
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- HNSW index for fast similarity search
CREATE INDEX idx_document_chunks_embedding
ON document_chunks USING hnsw (embedding vector_cosine_ops);
```

## API Endpoints

### Upload Document

```http
POST /api/ia-me/context/documents
Content-Type: multipart/form-data

file: <binary>
name: Optional display name
```

Response:
```json
{
  "id": "uuid",
  "name": "document.pdf",
  "type": "pdf",
  "status": "pending",
  "createdAt": "2026-01-08T..."
}
```

### Get Document Status

```http
GET /api/ia-me/context/documents/:id
```

Response:
```json
{
  "id": "uuid",
  "name": "document.pdf",
  "status": "ready",
  "chunkCount": 15,
  "createdAt": "2026-01-08T..."
}
```

## Edge Function Deployment

### Prerequisites

1. Supabase CLI installed
2. Project linked: `supabase link --project-ref oncdgvdokmbjhofhtdfq`

### Deploy

```bash
# Set OpenAI API key as secret
supabase secrets set OPENAI_API_KEY=sk-...

# Deploy the function
supabase functions deploy process-document --no-verify-jwt

# Verify deployment
supabase functions list
```

### Test Locally

```bash
# Start local Supabase
supabase start

# Serve function locally
supabase functions serve process-document --env-file .env.local

# Test with curl
curl -X POST http://localhost:54321/functions/v1/process-document \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $SUPABASE_ANON_KEY" \
  -d '{"documentId": "uuid", "filePath": "path", "fileType": "pdf"}'
```

## Troubleshooting

### Memory Issues

If you still see memory issues:

1. **Check heap size:**
   ```bash
   NODE_OPTIONS="--max-old-space-size=2048" npm run dev
   ```

2. **Enable Edge Function processing:**
   ```env
   USE_EDGE_FUNCTION_PROCESSING=true
   ```

3. **Reduce file size limits** in `context.ts`

### PDF Extraction Fails

1. **Ensure Poppler is installed:**
   ```bash
   # macOS
   brew install poppler

   # Ubuntu/Debian
   apt-get install poppler-utils

   # Alpine
   apk add poppler-utils
   ```

2. **Check pdftotext is in PATH:**
   ```bash
   which pdftotext
   pdftotext -v
   ```

### Edge Function Errors

1. **Check function logs:**
   ```bash
   supabase functions logs process-document
   ```

2. **Verify secrets are set:**
   ```bash
   supabase secrets list
   ```

3. **Test function locally** before deploying

## Performance Benchmarks

| Document | Size | Chunks | Local Time | Edge Time |
|----------|------|--------|------------|-----------|
| Small PDF | 239KB | 8 | ~3s | ~4s |
| Medium PDF | 1MB | 35 | ~8s | ~10s |
| Large PDF | 5MB | 150 | ~25s | ~30s |

Edge Function has slightly higher latency due to cold starts, but provides better isolation for production workloads.

## Future Improvements

1. **Parallel Chunk Processing** - Process multiple batches concurrently
2. **Smart Chunking** - Use semantic boundaries (headings, paragraphs)
3. **Incremental Updates** - Only re-embed changed chunks
4. **Compression** - Store compressed chunks to reduce storage
5. **Caching** - Cache embeddings for duplicate content
