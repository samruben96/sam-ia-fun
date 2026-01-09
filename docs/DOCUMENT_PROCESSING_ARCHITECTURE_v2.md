# Document Processing Architecture v2.0

## Executive Summary

The current document processing pipeline is experiencing critical resource exhaustion failures:
- **Supabase Edge Function**: Hitting `WORKER_LIMIT` (128MB memory, limited CPU)
- **Local Poppler Processing**: Exhausting 4GB Node.js heap limit
- **Root Cause**: Edge Functions are HTTP request handlers (designed for <1s), not batch job processors (30-60s needed)

This document outlines a new architecture that solves these issues permanently.

---

## Problem Analysis

### Current Architecture Failures

| Component | Limit | Issue |
|-----------|-------|-------|
| Edge Function Memory | 128MB | Base64 encoding causes 3-5x memory amplification |
| Edge Function CPU | 50-1000ms | AI extraction takes 5-15 seconds |
| Edge Function Wall Clock | 150s-600s | Processing takes 30-60s but workers terminate |
| Node.js Heap | 4GB | Concurrent uploads multiply memory usage |
| `EdgeRuntime.waitUntil` | N/A | Designed for <5s tasks, not 30-60s processing |

### Memory Amplification Chain

For a 10MB PDF:
1. Original buffer: 10MB
2. Base64 string: 13.3MB (33% larger)
3. Extracted text: ~4MB
4. Cleaned text copy: ~4MB
5. Chunks array: ~300KB
6. Embeddings: ~900KB
7. **Peak memory: ~35-45MB per document**

With concurrent uploads, this quickly exceeds Edge Function limits.

---

## Recommended Solution: Render Microservice + Docling

### Architecture Overview

```
┌──────────────┐     ┌─────────────────┐     ┌──────────────────────┐
│   Client     │────▶│  Express Server │────▶│  Render Docling      │
│   (React)    │     │  (Render)       │     │  Microservice        │
└──────────────┘     └─────────────────┘     └──────────────────────┘
                              │                        │
                              ▼                        ▼
                     ┌─────────────────┐     ┌──────────────────────┐
                     │ Supabase        │     │ OpenAI Embeddings    │
                     │ Storage + DB    │     │ API                  │
                     └─────────────────┘     └──────────────────────┘
```

### Why This Architecture?

1. **Process Isolation**: Document processing runs in dedicated container (not shared with API server)
2. **Configurable Resources**: 2GB+ RAM, no CPU limits
3. **Horizontal Scaling**: Add more workers as needed
4. **No Edge Function Limits**: Render containers can run for minutes without timeout
5. **Docling Quality**: 97.9% table accuracy, MIT license, IBM-backed

---

## Implementation Plan

### Phase 1: Deploy Docling Microservice on Render (Week 1)

**1.1 Create Docker-based Docling Service**

Create new directory: `/docling-service/`

```dockerfile
# /docling-service/Dockerfile
FROM python:3.11-slim

# Install system dependencies
RUN apt-get update && apt-get install -y \
    libgl1-mesa-glx \
    libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

# Install Python dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy application
COPY . /app
WORKDIR /app

# Run the service
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
```

```text
# /docling-service/requirements.txt
fastapi==0.109.0
uvicorn==0.27.0
docling==2.0.0
python-multipart==0.0.6
httpx==0.26.0
```

```python
# /docling-service/main.py
from fastapi import FastAPI, UploadFile, HTTPException
from docling.document_converter import DocumentConverter
from docling.chunking import HybridChunker
import tempfile
import os

app = FastAPI(title="Docling Document Processing Service")

# Initialize converter once (expensive)
converter = DocumentConverter()
chunker = HybridChunker(max_tokens=500)

@app.post("/extract")
async def extract_document(
    file: UploadFile,
    chunk_size: int = 2000,
    chunk_overlap: int = 200
):
    """Extract text from document and return chunks"""

    # Save uploaded file to temp location
    with tempfile.NamedTemporaryFile(delete=False, suffix=f".{file.filename.split('.')[-1]}") as tmp:
        content = await file.read()
        tmp.write(content)
        tmp_path = tmp.name

    try:
        # Convert document
        result = converter.convert(tmp_path)

        # Get markdown output
        markdown = result.document.export_to_markdown()

        # Chunk the text
        chunks = list(chunker.chunk(result.document))

        return {
            "success": True,
            "text": markdown,
            "chunks": [{"content": str(c), "index": i} for i, c in enumerate(chunks)],
            "chunk_count": len(chunks),
            "extraction_method": "docling"
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        os.unlink(tmp_path)

@app.get("/health")
async def health():
    return {"status": "healthy"}
```

**1.2 Deploy to Render**

```yaml
# /docling-service/render.yaml
services:
  - type: web
    name: docling-service
    runtime: docker
    dockerfilePath: ./Dockerfile
    envVars:
      - key: PORT
        value: 8000
    healthCheckPath: /health
    plan: standard  # 2GB RAM minimum
```

**1.3 Update Express Server to Use Docling Service**

```typescript
// /server/src/services/docling.ts
import { createClient } from '@supabase/supabase-js'

const DOCLING_SERVICE_URL = process.env.DOCLING_SERVICE_URL || 'http://localhost:8000'

interface DoclingExtractionResult {
  success: boolean
  text: string
  chunks: Array<{ content: string; index: number }>
  chunk_count: number
  extraction_method: string
}

export async function extractWithDocling(
  fileBuffer: Buffer,
  fileName: string
): Promise<DoclingExtractionResult> {
  const formData = new FormData()
  formData.append('file', new Blob([fileBuffer]), fileName)

  const response = await fetch(`${DOCLING_SERVICE_URL}/extract`, {
    method: 'POST',
    body: formData,
  })

  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Docling extraction failed: ${error}`)
  }

  return response.json()
}
```

### Phase 2: Update Document Processing Flow (Week 1-2)

**2.1 New Processing Route**

```typescript
// /server/src/routes/context.ts - Updated upload handler

import { extractWithDocling } from '../services/docling.js'
import { generateEmbeddings } from '../services/rag.js'

// In the upload handler, replace AI extraction with Docling:
if (isDoclingEnabled()) {
  // Extract with Docling microservice
  const extraction = await extractWithDocling(file.buffer, file.originalname)

  // Generate embeddings for each chunk
  const embeddings = await generateEmbeddings(
    extraction.chunks.map(c => c.content)
  )

  // Store chunks in database
  const chunkInserts = extraction.chunks.map((chunk, i) => ({
    document_id: doc.id,
    content: chunk.content,
    chunk_index: chunk.index,
    embedding: embeddings[i],
    metadata: { extractionMethod: 'docling' }
  }))

  await supabase.from('document_chunks').insert(chunkInserts)

  // Update document status
  await supabase
    .from('documents')
    .update({
      status: 'ready',
      chunk_count: extraction.chunk_count
    })
    .eq('id', doc.id)

  return res.json({
    id: doc.id,
    name: doc.name,
    status: 'ready',
    chunkCount: extraction.chunk_count,
    processingMethod: 'docling'
  })
}
```

**2.2 Environment Variables**

```env
# /server/.env
USE_DOCLING=true
DOCLING_SERVICE_URL=https://docling-service.onrender.com
```

### Phase 3: Deprecate Edge Function (Week 2)

**3.1 Remove Edge Function Processing**

```typescript
// Set USE_AI_EXTRACTION=false in .env
// Remove triggerAIExtractionProcessing calls
// Keep Edge Function code for reference/rollback
```

**3.2 Update Feature Flags**

```typescript
// /server/src/services/documents.ts
export function isDoclingEnabled(): boolean {
  return process.env.USE_DOCLING === 'true'
}

export function isAIExtractionEnabled(): boolean {
  // Deprecated - use Docling instead
  return process.env.USE_AI_EXTRACTION === 'true' && !isDoclingEnabled()
}
```

---

## Alternative Options Considered

### Option A: AWS Textract (Cloud Service)

| Pros | Cons |
|------|------|
| Excellent OCR quality | AWS lock-in |
| Managed service | Cost: $0.0015-$0.025/page |
| HIPAA compliant | Requires S3 + SNS/SQS for async |

**Verdict**: Good for enterprise scale, but adds AWS dependency.

### Option B: Unstructured.io (Self-Hosted)

| Pros | Cons |
|------|------|
| Built for RAG pipelines | Open source has limitations |
| 65+ file formats | Best features on paid SaaS |
| Memory management built-in | |

**Verdict**: Good alternative to Docling, similar deployment pattern.

### Option C: Simple AI Vision (agency-cfo-bot Pattern)

| Pros | Cons |
|------|------|
| Simplest implementation | No embeddings/RAG |
| No extraction libraries | Stores structured JSON only |
| Handles scanned PDFs | Limited to AI's context window |

**Verdict**: Consider for simpler use cases, but IA Near Me needs RAG.

### Option D: Marker (PDF to Markdown)

| Pros | Cons |
|------|------|
| High quality output | Known memory leaks |
| Optimized for technical docs | Requires GPU for speed |
| Open source | PDF-only |

**Verdict**: Memory issues make it unsuitable.

---

## Task Assignments

### Backend Developer
- [ ] Create `/docling-service/` directory with Dockerfile, requirements.txt, main.py
- [ ] Set up Render deployment (render.yaml)
- [ ] Create `/server/src/services/docling.ts` client
- [ ] Update `/server/src/routes/context.ts` upload handler
- [ ] Add environment variables for Docling service URL

### Frontend Developer
- [ ] Update `useDocumentStatus` hook to handle new processing flow
- [ ] Remove polling for Edge Function (Docling is synchronous)
- [ ] Add loading states for longer processing times
- [ ] Update error messages for new failure modes

### SQL Pro
- [ ] No schema changes needed (using existing document_chunks table)
- [ ] Add index on `document_chunks.document_id` if not exists
- [ ] Review query performance for chunk retrieval

### DevOps/Infrastructure
- [ ] Deploy Docling service to Render
- [ ] Configure environment variables in Render
- [ ] Set up health check monitoring
- [ ] Configure auto-scaling if needed

---

## Success Metrics

| Metric | Current | Target |
|--------|---------|--------|
| Processing success rate | ~30% (memory failures) | >99% |
| Max document size | 1-2MB (crashes) | 10MB+ |
| Processing time (10MB PDF) | N/A (crashes) | <60 seconds |
| Memory usage per document | 35-45MB (Edge Function) | Isolated in container |
| Concurrent documents | 1-2 (before crash) | 10+ |

---

## Rollback Plan

If Docling service has issues:

1. **Immediate**: Set `USE_DOCLING=false`, falls back to local processing
2. **Short-term**: Re-enable Edge Function with `USE_AI_EXTRACTION=true`
3. **Long-term**: Edge Function code preserved in `/supabase/functions/parse-document-ai/`

---

## Timeline

| Week | Milestone |
|------|-----------|
| Week 1 | Deploy Docling service to Render, basic integration |
| Week 1-2 | Update Express routes, test end-to-end |
| Week 2 | Deprecate Edge Function, remove feature flags |
| Week 3 | Monitor production, optimize as needed |

---

## Cost Analysis

### Current (Edge Functions)
- Supabase Edge Function: Included in plan
- **Hidden cost**: Failed processing = lost time + user frustration

### New (Render Docling Service)
- Render Standard plan: ~$25/month (2GB RAM)
- OpenAI embeddings: ~$0.0001/1K tokens (unchanged)
- **ROI**: Reliable processing + better extraction quality

---

## Appendix: Docling Capabilities

### Document Support
- PDF (including scanned/OCR)
- DOCX, PPTX, XLSX
- HTML, Markdown
- Images (PNG, JPEG, TIFF)

### Extraction Quality
- **Table accuracy**: 97.9% (DocLayNet model)
- **OCR support**: EasyOCR, Tesseract, RapidOCR
- **Structure preservation**: Headings, lists, code blocks
- **Reading order**: Multi-column layout detection

### Resource Requirements
- **Memory**: 4-8GB recommended (2GB minimum)
- **Storage**: ~3GB for models
- **CPU**: Multi-core recommended
- **GPU**: Optional (speeds up OCR)

---

## References

- [Docling GitHub](https://github.com/docling-project/docling)
- [Docling Documentation](https://docling-project.github.io/docling/)
- [Render Docker Deployment](https://render.com/docs/docker)
- [Supabase Edge Functions Limits](https://supabase.com/docs/guides/functions/limits)
