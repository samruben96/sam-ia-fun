# Process Document Edge Function

Supabase Edge Function for document processing. Offloads heavy PDF/DOCX processing from the Node.js server to isolated Deno containers.

## Overview

This function handles:
- PDF text extraction (using `pdf-parse`)
- DOCX text extraction (using `fflate` for ZIP)
- TXT/MD text cleaning
- Recursive text chunking
- OpenAI embedding generation
- Supabase database storage

## Why Edge Function?

The original Node.js implementation had memory issues:
- O(n²) string concatenation caused 4GB heap crashes
- Shared memory with Express server
- No automatic scaling

Edge Functions provide:
- **Isolated memory** - Each invocation has its own container
- **Auto-scaling** - Handles concurrent uploads automatically
- **Failure isolation** - Crashes don't affect Express server
- **No system dependencies** - Pure JavaScript (no Poppler needed)

## Prerequisites

1. **Supabase CLI** installed and authenticated
2. **Project linked:** `supabase link --project-ref oncdgvdokmbjhofhtdfq`
3. **OpenAI API key** for embeddings

## Deployment

### 1. Set Secrets

```bash
# Set OpenAI API key (required for embeddings)
supabase secrets set OPENAI_API_KEY=sk-your-openai-key

# Verify secrets
supabase secrets list
```

### 2. Deploy Function

```bash
# Deploy with JWT verification disabled (we use service role key)
supabase functions deploy process-document --no-verify-jwt

# Verify deployment
supabase functions list
```

### 3. Enable in Express Server

Add to your `.env`:
```env
USE_EDGE_FUNCTION_PROCESSING=true
```

## Local Development

### Start Local Supabase

```bash
supabase start
```

### Serve Function Locally

```bash
# Create .env.local with:
# OPENAI_API_KEY=sk-...

supabase functions serve process-document --env-file .env.local
```

### Test with curl

```bash
curl -X POST http://localhost:54321/functions/v1/process-document \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..." \
  -d '{
    "documentId": "550e8400-e29b-41d4-a716-446655440000",
    "filePath": "agents/123/document.pdf",
    "fileType": "pdf"
  }'
```

Expected response:
```json
{
  "status": "processing",
  "documentId": "550e8400-e29b-41d4-a716-446655440000"
}
```

## API

### Request

```http
POST /functions/v1/process-document
Authorization: Bearer <service-role-key>
Content-Type: application/json

{
  "documentId": "uuid",      // Document record ID in documents table
  "filePath": "string",      // Path in Supabase Storage (documents bucket)
  "fileType": "string"       // pdf, docx, txt, md, or MIME type
}
```

### Response

**Success (202 Accepted):**
```json
{
  "status": "processing",
  "documentId": "uuid"
}
```

**Error (400 Bad Request):**
```json
{
  "error": "Missing required fields: documentId, filePath, fileType"
}
```

## Processing Flow

```
1. Receive POST request with documentId, filePath, fileType
2. Return 202 Accepted immediately
3. Background processing via EdgeRuntime.waitUntil():
   a. Update document status to 'processing'
   b. Download file from Supabase Storage
   c. Extract text based on file type
   d. Clean and normalize text (O(n) algorithm)
   e. Split into chunks (2000 chars, 200 overlap)
   f. Generate embeddings in batches of 3
   g. Insert chunks into document_chunks table
   h. Update document status to 'ready'
4. On error: Update status to 'error' with message
```

## Configuration

### Chunk Settings (hardcoded)

```typescript
const CHUNK_CONFIG = {
  targetSize: 2000,  // Characters per chunk
  minSize: 500,      // Minimum chunk size
  maxSize: 4000,     // Maximum chunk size
  overlap: 200,      // Overlap between chunks
}
```

### Embedding Settings

```typescript
const EMBEDDING_MODEL = 'text-embedding-3-small'
const EMBEDDING_DIMENSIONS = 1536
const BATCH_SIZE = 3  // Chunks per API call
```

## Supported File Types

| Type | MIME Type | Extraction Method |
|------|-----------|-------------------|
| PDF | application/pdf | pdf-parse (npm) |
| DOCX | application/vnd.openxmlformats-officedocument.wordprocessingml.document | fflate (ZIP) |
| TXT | text/plain | Direct decode |
| MD | text/markdown | Direct decode |

## Monitoring

### View Logs

```bash
# Real-time logs
supabase functions logs process-document --tail

# Recent logs
supabase functions logs process-document
```

### Check Document Status

```sql
SELECT id, name, status, error_message, chunk_count
FROM documents
WHERE id = 'your-document-id';
```

### Verify Chunks

```sql
SELECT id, chunk_index, length(content) as content_length
FROM document_chunks
WHERE document_id = 'your-document-id'
ORDER BY chunk_index;
```

## Troubleshooting

### Function Not Responding

1. Check if function is deployed:
   ```bash
   supabase functions list
   ```

2. Check logs for errors:
   ```bash
   supabase functions logs process-document
   ```

3. Verify secrets are set:
   ```bash
   supabase secrets list
   ```

### PDF Extraction Fails

- Check if PDF is password-protected (not supported)
- Check if PDF contains extractable text (scanned images need OCR)
- Check function logs for specific error

### Embeddings Fail

1. Verify OPENAI_API_KEY is set:
   ```bash
   supabase secrets list
   ```

2. Check OpenAI API quota/billing

3. Check logs for API error messages

### Document Stuck in 'processing'

The function may have timed out or crashed. Check:

1. Function logs for errors
2. Document status and error_message:
   ```sql
   SELECT status, error_message FROM documents WHERE id = '...';
   ```

3. Reset manually if needed:
   ```sql
   UPDATE documents SET status = 'pending', error_message = NULL WHERE id = '...';
   ```

## Limits

| Limit | Value |
|-------|-------|
| Wall clock time | 400 seconds |
| Memory | 256MB (free) / 512MB (paid) |
| Ephemeral storage | 256MB (free) / 512MB (paid) |
| Request body | 6MB |

For very large files, consider:
- Splitting into smaller chunks before upload
- Using background job queue (e.g., pgmq)
- Increasing timeout in config.toml

## Files

```
supabase/functions/process-document/
├── index.ts     # Main function code
└── README.md    # This file
```
