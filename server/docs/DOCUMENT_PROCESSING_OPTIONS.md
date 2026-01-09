# Document Processing Architecture Options

> **Status:** Evaluation Document
> **Created:** 2026-01-08
> **Context:** Memory heap overflow issues with current local PDF processing

## Executive Summary

This document evaluates alternative architectures for document processing in the IA Near Me platform. The current approach (Poppler-based local extraction) has experienced memory issues despite O(n) optimizations. We evaluate five alternative approaches ranging from simple fixes to complete architecture changes.

---

## Current Architecture

### How It Works Today

```
Upload → Supabase Storage → Express Server → Poppler (pdftotext) → Text Cleaning → Chunking → OpenAI Embeddings → pgvector
```

### Current Stack

| Component | Technology | Location |
|-----------|------------|----------|
| PDF Extraction | Poppler (`pdftotext`) | Local subprocess |
| DOCX Extraction | Mammoth | In-process |
| Text Cleaning | Custom `cleanTextLight()` | In-process |
| Chunking | Recursive text splitter | In-process |
| Embeddings | OpenAI `text-embedding-3-small` | API call |
| Storage | Supabase pgvector | Remote |

### Known Issues

1. **Memory pressure** - All processing shares Node.js heap with Express server
2. **No isolation** - Document processing crash takes down the API
3. **No scaling** - Single-threaded, no concurrent document handling
4. **System dependency** - Requires Poppler installed on host

---

## Option 1: AI-Based Extraction (Recommended)

### Overview

Replace local PDF parsing with AI vision models that can read documents directly. This is the approach used by the working `agency-cfo-bot` reference project.

### Architecture

```
Upload → Supabase Storage → Edge Function → AI Vision API (Gemini/Claude) → Structured JSON → Chunking → Embeddings → pgvector
```

### How It Works

1. Upload file to Supabase Storage
2. Edge Function downloads file, converts to base64
3. Send to multimodal AI (Claude Vision or Gemini)
4. AI extracts text and structure as JSON
5. Process JSON into chunks and embeddings

### Implementation

```typescript
// supabase/functions/parse-document-ai/index.ts
import Anthropic from '@anthropic-ai/sdk';

const anthropic = new Anthropic();

Deno.serve(async (req) => {
  const { documentId, filePath, fileType } = await req.json();

  // Download from storage
  const { data: fileData } = await supabase.storage
    .from('documents')
    .download(filePath);

  // Convert to base64
  const base64Content = await fileToBase64(fileData);

  // Determine media type
  const mediaType = fileType === 'pdf'
    ? 'application/pdf'
    : `image/${fileType}`;

  // Extract with Claude Vision
  const response = await anthropic.messages.create({
    model: 'claude-sonnet-4-20250514',
    max_tokens: 16000,
    messages: [{
      role: 'user',
      content: [
        {
          type: 'document',
          source: {
            type: 'base64',
            media_type: mediaType,
            data: base64Content,
          },
        },
        {
          type: 'text',
          text: `Extract all text content from this document.
                 Preserve the structure and formatting.
                 Return the text in a clean, readable format.
                 Do not summarize - extract the complete text.`,
        },
      ],
    }],
  });

  const extractedText = response.content[0].type === 'text'
    ? response.content[0].text
    : '';

  // Process extracted text into chunks
  const chunks = chunkText(extractedText, 2000, 200);

  // Generate embeddings and store
  await processChunks(documentId, chunks);

  return new Response(JSON.stringify({
    status: 'complete',
    chunkCount: chunks.length
  }));
});

async function fileToBase64(blob: Blob): Promise<string> {
  const arrayBuffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}
```

### Pros

- No system dependencies (no Poppler)
- Works in serverless/Edge Functions
- Handles complex layouts, tables, images
- Can extract structured data (not just text)
- Memory-safe (processing happens in AI API)
- Can handle scanned documents (OCR built-in)

### Cons

- Higher per-document cost (~$0.01-0.05 per page)
- Slower (10-60 seconds per document vs 2-5 seconds)
- API rate limits apply
- Requires internet connectivity
- Large documents may need pagination

### Cost Analysis

| Document Size | Claude Sonnet Cost | Gemini Flash Cost |
|--------------|-------------------|-------------------|
| 1 page PDF | ~$0.01 | ~$0.001 |
| 10 page PDF | ~$0.10 | ~$0.01 |
| 50 page PDF | ~$0.50 | ~$0.05 |

### Best For

- Complex PDFs with tables, forms, mixed layouts
- Scanned documents requiring OCR
- When you need structured extraction (not just text)
- Serverless deployments without system dependencies

---

## Option 2: Queue-Based Processing with BullMQ

### Overview

Offload document processing to background workers using Redis-backed queues. Processing runs in isolated worker processes, preventing memory issues from affecting the main API.

### Architecture

```
Upload → API → Redis Queue → Worker Process → Poppler → Chunks → Embeddings → pgvector
                    ↓
              Progress Updates → WebSocket/Polling → Client
```

### How It Works

1. API receives upload, stores file, returns immediately with job ID
2. Job added to Redis queue
3. Separate worker process picks up job
4. Worker processes document in isolation
5. Progress updates sent via Redis pub/sub
6. Client polls or receives WebSocket updates

### Implementation

```typescript
// server/src/queues/documentQueue.ts
import { Queue, Worker, Job } from 'bullmq';
import IORedis from 'ioredis';

const connection = new IORedis(process.env.REDIS_URL!, {
  maxRetriesPerRequest: null,
});

// Queue for document processing
export const documentQueue = new Queue('document-processing', {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000,
    },
    removeOnComplete: { count: 100 },
    removeOnFail: { count: 50 },
  },
});

// Add document to queue
export async function queueDocumentProcessing(
  documentId: string,
  filePath: string,
  fileType: string,
  agentId: string
): Promise<string> {
  const job = await documentQueue.add(
    'process-document',
    {
      documentId,
      filePath,
      fileType,
      agentId,
    },
    {
      priority: 1,
      jobId: `doc-${documentId}`,
    }
  );

  return job.id!;
}

// Get job status
export async function getJobStatus(jobId: string) {
  const job = await documentQueue.getJob(jobId);
  if (!job) return null;

  const state = await job.getState();
  const progress = job.progress;

  return {
    id: job.id,
    state,
    progress,
    data: job.data,
    failedReason: job.failedReason,
    finishedOn: job.finishedOn,
  };
}
```

```typescript
// server/src/workers/documentWorker.ts
import { Worker, Job } from 'bullmq';
import IORedis from 'ioredis';
import { processDocument } from '../services/documents';
import { supabase } from '../lib/supabase';

const connection = new IORedis(process.env.REDIS_URL!, {
  maxRetriesPerRequest: null,
});

const worker = new Worker(
  'document-processing',
  async (job: Job) => {
    const { documentId, filePath, fileType } = job.data;

    try {
      // Update status to processing
      await supabase
        .from('documents')
        .update({ status: 'processing' })
        .eq('id', documentId);

      // Download file from storage
      const { data: fileData } = await supabase.storage
        .from('documents')
        .download(filePath);

      if (!fileData) {
        throw new Error('File not found in storage');
      }

      const buffer = Buffer.from(await fileData.arrayBuffer());

      // Process with progress updates
      await processDocumentWithProgress(
        documentId,
        buffer,
        fileType,
        (progress: number, message: string) => {
          job.updateProgress({ percent: progress, message });
        }
      );

      // Update status to ready
      await supabase
        .from('documents')
        .update({ status: 'ready' })
        .eq('id', documentId);

      return { documentId, status: 'complete' };

    } catch (error) {
      // Update status to error
      await supabase
        .from('documents')
        .update({
          status: 'error',
          error_message: error.message,
        })
        .eq('id', documentId);

      throw error;
    }
  },
  {
    connection,
    concurrency: 2, // Process 2 documents at a time
    limiter: {
      max: 10,
      duration: 60000, // Max 10 jobs per minute
    },
  }
);

worker.on('completed', (job) => {
  console.log(`Job ${job.id} completed`);
});

worker.on('failed', (job, err) => {
  console.error(`Job ${job?.id} failed:`, err.message);
});

// Graceful shutdown
process.on('SIGTERM', async () => {
  await worker.close();
});
```

```typescript
// server/src/routes/context.ts - Updated endpoint
router.post('/documents', upload.single('file'), async (req, res) => {
  // ... validation and storage upload ...

  // Queue for background processing
  const jobId = await queueDocumentProcessing(
    document.id,
    storagePath,
    fileType,
    req.agent.id
  );

  // Return immediately with job ID
  res.status(202).json({
    id: document.id,
    jobId,
    status: 'queued',
    message: 'Document queued for processing',
  });
});

// Status endpoint
router.get('/documents/:id/status', async (req, res) => {
  const jobStatus = await getJobStatus(`doc-${req.params.id}`);
  const doc = await getDocument(req.params.id);

  res.json({
    documentId: req.params.id,
    status: doc?.status || 'unknown',
    jobStatus: jobStatus?.state,
    progress: jobStatus?.progress,
  });
});
```

### Infrastructure Requirements

```yaml
# docker-compose.yml addition
services:
  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"
    volumes:
      - redis_data:/data
    command: redis-server --appendonly yes

  document-worker:
    build: ./server
    command: npm run worker
    environment:
      - REDIS_URL=redis://redis:6379
      - NODE_OPTIONS=--max-old-space-size=1024
    depends_on:
      - redis
    deploy:
      replicas: 2
```

### Pros

- Complete memory isolation (worker crash doesn't affect API)
- Automatic retries with exponential backoff
- Progress tracking built-in
- Horizontally scalable (add more workers)
- Persistent queue (survives restarts)
- Rate limiting built-in
- Priority queues for important documents

### Cons

- Requires Redis infrastructure
- More complex deployment
- Additional monitoring needed
- Cold start latency for workers
- Cost of Redis hosting

### Cost Analysis

| Provider | Redis Plan | Monthly Cost |
|----------|------------|--------------|
| Render | Starter | $7/month |
| Railway | Hobby | $5/month |
| Upstash | Free tier | $0 (10K commands/day) |
| Redis Cloud | Free tier | $0 (30MB) |

### Best For

- Production deployments with high document volume
- When API reliability is critical
- Multi-tenant systems with fair processing
- When you need detailed job tracking

---

## Option 3: Worker Threads (In-Process Isolation)

### Overview

Use Node.js Worker Threads to run document processing in separate V8 isolates. Provides memory isolation without external services.

### Architecture

```
Upload → API → Worker Thread Pool → Processing → Main Thread → Response
```

### Implementation

```typescript
// server/src/workers/documentProcessor.worker.ts
import { parentPort, workerData } from 'worker_threads';
import { extractText, chunkText } from '../services/documents.js';
import { generateEmbeddings } from '../services/rag.js';

interface WorkerInput {
  buffer: ArrayBuffer;
  fileType: string;
  documentId: string;
}

interface WorkerOutput {
  success: boolean;
  chunks?: Array<{ content: string; embedding: number[] }>;
  error?: string;
}

async function processInWorker(): Promise<void> {
  if (!parentPort) {
    throw new Error('Must be run as worker thread');
  }

  const { buffer, fileType, documentId } = workerData as WorkerInput;

  try {
    // Report progress
    parentPort.postMessage({ type: 'progress', percent: 10, message: 'Extracting text' });

    // Extract text
    const nodeBuffer = Buffer.from(buffer);
    const text = await extractText(nodeBuffer, fileType);

    parentPort.postMessage({ type: 'progress', percent: 30, message: 'Chunking text' });

    // Chunk text
    const chunks = chunkText(text, 2000, 200);

    parentPort.postMessage({ type: 'progress', percent: 50, message: 'Generating embeddings' });

    // Generate embeddings in batches
    const results: Array<{ content: string; embedding: number[] }> = [];
    const batchSize = 3;

    for (let i = 0; i < chunks.length; i += batchSize) {
      const batch = chunks.slice(i, i + batchSize);
      const embeddings = await generateEmbeddings(batch);

      for (let j = 0; j < batch.length; j++) {
        results.push({
          content: batch[j],
          embedding: embeddings[j],
        });
      }

      const progress = 50 + ((i + batch.length) / chunks.length) * 45;
      parentPort.postMessage({
        type: 'progress',
        percent: Math.round(progress),
        message: `Processing chunk ${i + batch.length}/${chunks.length}`,
      });
    }

    parentPort.postMessage({ type: 'progress', percent: 100, message: 'Complete' });

    // Send final result
    const output: WorkerOutput = {
      success: true,
      chunks: results,
    };
    parentPort.postMessage({ type: 'result', data: output });

  } catch (error) {
    const output: WorkerOutput = {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
    parentPort.postMessage({ type: 'result', data: output });
  }
}

processInWorker();
```

```typescript
// server/src/services/workerPool.ts
import { Worker } from 'worker_threads';
import { EventEmitter } from 'events';
import path from 'path';

interface PooledWorker {
  worker: Worker;
  busy: boolean;
}

interface ProcessingResult {
  success: boolean;
  chunks?: Array<{ content: string; embedding: number[] }>;
  error?: string;
}

class DocumentWorkerPool extends EventEmitter {
  private workers: PooledWorker[] = [];
  private queue: Array<{
    buffer: Buffer;
    fileType: string;
    documentId: string;
    resolve: (result: ProcessingResult) => void;
    reject: (error: Error) => void;
    onProgress?: (percent: number, message: string) => void;
  }> = [];
  private maxWorkers: number;
  private workerPath: string;

  constructor(maxWorkers: number = 4) {
    super();
    this.maxWorkers = maxWorkers;
    this.workerPath = path.join(__dirname, 'documentProcessor.worker.js');
  }

  async process(
    buffer: Buffer,
    fileType: string,
    documentId: string,
    onProgress?: (percent: number, message: string) => void
  ): Promise<ProcessingResult> {
    return new Promise((resolve, reject) => {
      this.queue.push({
        buffer,
        fileType,
        documentId,
        resolve,
        reject,
        onProgress,
      });
      this.processQueue();
    });
  }

  private processQueue(): void {
    if (this.queue.length === 0) return;

    // Find or create available worker
    let pooledWorker = this.workers.find((w) => !w.busy);

    if (!pooledWorker && this.workers.length < this.maxWorkers) {
      const worker = new Worker(this.workerPath);
      pooledWorker = { worker, busy: false };
      this.workers.push(pooledWorker);
    }

    if (!pooledWorker) return; // All workers busy

    const job = this.queue.shift();
    if (!job) return;

    pooledWorker.busy = true;
    const { worker } = pooledWorker;

    // Set up new worker with job data
    const jobWorker = new Worker(this.workerPath, {
      workerData: {
        buffer: job.buffer.buffer,
        fileType: job.fileType,
        documentId: job.documentId,
      },
    });

    jobWorker.on('message', (message) => {
      if (message.type === 'progress' && job.onProgress) {
        job.onProgress(message.percent, message.message);
      } else if (message.type === 'result') {
        pooledWorker!.busy = false;
        job.resolve(message.data);
        jobWorker.terminate();
        this.processQueue();
      }
    });

    jobWorker.on('error', (error) => {
      pooledWorker!.busy = false;
      job.reject(error);
      jobWorker.terminate();
      this.processQueue();
    });

    jobWorker.on('exit', (code) => {
      if (code !== 0) {
        pooledWorker!.busy = false;
        job.reject(new Error(`Worker exited with code ${code}`));
        this.processQueue();
      }
    });
  }

  async shutdown(): Promise<void> {
    await Promise.all(
      this.workers.map((w) => w.worker.terminate())
    );
    this.workers = [];
  }
}

export const workerPool = new DocumentWorkerPool(
  parseInt(process.env.DOCUMENT_WORKER_COUNT || '4')
);
```

### Pros

- No external services required
- True parallel processing
- Memory isolation per worker
- Can share memory with SharedArrayBuffer
- Lower latency than queue-based

### Cons

- Still runs on same machine (limited by host memory)
- Worker crashes can still impact main process
- No persistence (in-flight jobs lost on restart)
- No built-in retry mechanism
- Harder to scale horizontally

### Best For

- Single-server deployments
- When you can't add Redis
- Lower document volumes
- When latency is critical

---

## Option 4: External Service (Unstructured.io)

### Overview

Use a specialized document parsing service that handles all the complexity of PDF extraction, OCR, table detection, and more.

### Architecture

```
Upload → API → Unstructured.io API → Structured Elements → Chunking → Embeddings → pgvector
```

### Implementation

```typescript
// server/src/services/unstructuredParser.ts
import axios from 'axios';
import FormData from 'form-data';

interface UnstructuredElement {
  type: string;
  text: string;
  metadata: {
    page_number?: number;
    filename?: string;
    languages?: string[];
    coordinates?: {
      points: number[][];
      system: string;
    };
  };
}

interface ParseResult {
  text: string;
  elements: UnstructuredElement[];
  metadata: {
    pageCount: number;
    languages: string[];
  };
}

export async function parseWithUnstructured(
  buffer: Buffer,
  filename: string,
  mimeType: string
): Promise<ParseResult> {
  const formData = new FormData();
  formData.append('files', buffer, {
    filename,
    contentType: mimeType,
  });

  // Optional: Request specific processing
  formData.append('strategy', 'hi_res'); // 'fast', 'hi_res', 'ocr_only'
  formData.append('pdf_infer_table_structure', 'true');
  formData.append('include_page_breaks', 'true');

  const apiUrl = process.env.UNSTRUCTURED_API_URL ||
    'https://api.unstructured.io/general/v0/general';

  const response = await axios.post<UnstructuredElement[]>(
    apiUrl,
    formData,
    {
      headers: {
        ...formData.getHeaders(),
        'unstructured-api-key': process.env.UNSTRUCTURED_API_KEY!,
      },
      timeout: 300000, // 5 min timeout for large docs
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
    }
  );

  const elements = response.data;

  // Convert elements to structured text
  const textParts: string[] = [];
  let currentPage = 0;

  for (const element of elements) {
    // Add page breaks
    if (element.metadata.page_number && element.metadata.page_number !== currentPage) {
      if (currentPage > 0) {
        textParts.push('\n---PAGE BREAK---\n');
      }
      currentPage = element.metadata.page_number;
    }

    // Format based on element type
    switch (element.type) {
      case 'Title':
        textParts.push(`\n## ${element.text}\n`);
        break;
      case 'Header':
        textParts.push(`\n### ${element.text}\n`);
        break;
      case 'ListItem':
        textParts.push(`- ${element.text}`);
        break;
      case 'Table':
        textParts.push(`\n[TABLE]\n${element.text}\n[/TABLE]\n`);
        break;
      case 'Image':
        textParts.push(`\n[IMAGE: ${element.text || 'No description'}]\n`);
        break;
      default:
        textParts.push(element.text);
    }
  }

  // Collect metadata
  const pages = new Set(elements.map(e => e.metadata.page_number).filter(Boolean));
  const languages = new Set(elements.flatMap(e => e.metadata.languages || []));

  return {
    text: textParts.join('\n'),
    elements,
    metadata: {
      pageCount: pages.size,
      languages: Array.from(languages),
    },
  };
}

// Wrapper for document processing
export async function processDocumentWithUnstructured(
  documentId: string,
  buffer: Buffer,
  filename: string,
  mimeType: string
): Promise<void> {
  // Parse document
  const result = await parseWithUnstructured(buffer, filename, mimeType);

  // Chunk the extracted text
  const chunks = chunkText(result.text, 2000, 200);

  // Generate embeddings and store
  await processChunks(documentId, chunks, result.metadata);
}
```

### Self-Hosted Option

```yaml
# docker-compose.yml
services:
  unstructured-api:
    image: quay.io/unstructured-io/unstructured-api:latest
    ports:
      - "8000:8000"
    environment:
      - UNSTRUCTURED_API_KEY=your-local-key
    volumes:
      - ./models:/home/notebook-user/.cache/huggingface
    deploy:
      resources:
        limits:
          memory: 4G
```

```typescript
// Use local instance
const apiUrl = process.env.UNSTRUCTURED_API_URL || 'http://localhost:8000/general/v0/general';
```

### Pros

- Best-in-class document parsing
- Handles complex layouts, tables, forms
- Built-in OCR for scanned documents
- Multiple strategies (fast, hi-res, ocr)
- Language detection
- Table structure extraction
- Can self-host for privacy

### Cons

- API latency (10-120 seconds per document)
- Cost for hosted API ($0.01-0.10 per page)
- Self-hosted requires significant resources (4GB+ RAM)
- Overkill for simple text documents
- Additional infrastructure to maintain

### Cost Analysis

| Plan | Cost | Limits |
|------|------|--------|
| Free Tier | $0 | 1,000 pages/month |
| Pay-as-you-go | $0.01/page | Unlimited |
| Self-hosted | $0 (infra only) | Unlimited |

### Best For

- Complex documents (forms, tables, mixed media)
- Documents requiring OCR
- When parsing quality is critical
- Enterprise deployments with self-hosting

---

## Option 5: Supabase Edge Functions (Enhanced)

### Overview

Improve the existing Edge Function approach with better error handling, streaming, and background processing.

### Architecture

```
Upload → API → Supabase Storage → Edge Function (triggered) → Processing → pgvector
                                        ↓
                              EdgeRuntime.waitUntil() for background work
```

### Implementation

```typescript
// supabase/functions/process-document-v2/index.ts
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface ProcessRequest {
  documentId: string;
  filePath: string;
  fileType: string;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { documentId, filePath, fileType } = await req.json() as ProcessRequest;

    // Validate input
    if (!documentId || !filePath || !fileType) {
      return new Response(
        JSON.stringify({ error: 'Missing required fields' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Return immediately, process in background
    const responsePromise = processDocumentBackground(documentId, filePath, fileType);

    // Use EdgeRuntime.waitUntil for background processing
    // @ts-ignore - Deno Deploy specific API
    if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime.waitUntil) {
      EdgeRuntime.waitUntil(responsePromise);
    }

    return new Response(
      JSON.stringify({
        status: 'processing',
        documentId,
        message: 'Document processing started in background'
      }),
      {
        status: 202,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    );

  } catch (error) {
    console.error('Request error:', error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});

async function processDocumentBackground(
  documentId: string,
  filePath: string,
  fileType: string
): Promise<void> {
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  try {
    // Update status to processing
    await supabase
      .from('documents')
      .update({ status: 'processing', updated_at: new Date().toISOString() })
      .eq('id', documentId);

    // Download file
    const { data: fileData, error: downloadError } = await supabase.storage
      .from('documents')
      .download(filePath);

    if (downloadError || !fileData) {
      throw new Error(`Failed to download file: ${downloadError?.message}`);
    }

    // Extract text based on file type
    let text: string;

    if (fileType === 'pdf' || fileType === 'application/pdf') {
      text = await extractPdfText(fileData);
    } else if (fileType === 'txt' || fileType === 'text/plain') {
      text = await fileData.text();
    } else if (fileType === 'md' || fileType === 'text/markdown') {
      text = await fileData.text();
    } else {
      throw new Error(`Unsupported file type: ${fileType}`);
    }

    // Clean text
    text = cleanText(text);

    if (!text || text.length < 10) {
      throw new Error('No text content extracted from document');
    }

    // Chunk text
    const chunks = chunkText(text, 2000, 200);
    console.log(`Created ${chunks.length} chunks from ${text.length} characters`);

    // Process chunks in batches
    const batchSize = 3;
    let processedChunks = 0;

    for (let i = 0; i < chunks.length; i += batchSize) {
      const batch = chunks.slice(i, i + batchSize);

      // Generate embeddings
      const embeddings = await generateEmbeddings(batch);

      // Insert chunks with embeddings
      const chunkRecords = batch.map((content, j) => ({
        document_id: documentId,
        content,
        chunk_index: i + j,
        embedding: embeddings[j],
        metadata: { batch: Math.floor(i / batchSize) },
      }));

      const { error: insertError } = await supabase
        .from('document_chunks')
        .insert(chunkRecords);

      if (insertError) {
        console.error('Chunk insert error:', insertError);
        throw new Error(`Failed to insert chunks: ${insertError.message}`);
      }

      processedChunks += batch.length;
      console.log(`Processed ${processedChunks}/${chunks.length} chunks`);
    }

    // Update document status to ready
    await supabase
      .from('documents')
      .update({
        status: 'ready',
        chunk_count: chunks.length,
        updated_at: new Date().toISOString(),
      })
      .eq('id', documentId);

    console.log(`Document ${documentId} processing complete`);

  } catch (error) {
    console.error('Processing error:', error);

    // Update status to error
    await supabase
      .from('documents')
      .update({
        status: 'error',
        error_message: error.message,
        updated_at: new Date().toISOString(),
      })
      .eq('id', documentId);
  }
}

// PDF extraction using pdf-parse
async function extractPdfText(blob: Blob): Promise<string> {
  const pdfParse = await import('npm:pdf-parse@1.1.1');
  const arrayBuffer = await blob.arrayBuffer();
  const buffer = new Uint8Array(arrayBuffer);

  const result = await pdfParse.default(buffer);
  return result.text;
}

// Text cleaning (O(n) array pattern)
function cleanText(text: string): string {
  const result: string[] = [];
  let lastChar = '';
  let spaceCount = 0;
  let newlineCount = 0;

  for (const char of text) {
    if (char === '\r') continue;

    if (char === '\n') {
      if (newlineCount < 2) {
        result.push('\n');
        newlineCount++;
      }
      spaceCount = 0;
      lastChar = '\n';
      continue;
    }

    if (char === ' ' || char === '\t') {
      if (spaceCount === 0 && lastChar !== '\n') {
        result.push(' ');
        spaceCount++;
      }
      continue;
    }

    result.push(char);
    lastChar = char;
    spaceCount = 0;
    newlineCount = 0;
  }

  return result.join('').trim();
}

// Chunking with overlap
function chunkText(text: string, size: number, overlap: number): string[] {
  if (text.length <= size) {
    return text.trim() ? [text.trim()] : [];
  }

  const chunks: string[] = [];
  let pos = 0;

  while (pos < text.length) {
    const end = Math.min(pos + size, text.length);
    const chunk = text.slice(pos, end).trim();

    if (chunk) {
      chunks.push(chunk);
    }

    pos = end - overlap;
    if (pos <= (chunks.length > 0 ? end - size : 0)) {
      pos = end;
    }
  }

  return chunks;
}

// OpenAI embeddings
async function generateEmbeddings(texts: string[]): Promise<number[][]> {
  const response = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${Deno.env.get('OPENAI_API_KEY')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'text-embedding-3-small',
      input: texts,
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`OpenAI API error: ${error}`);
  }

  const data = await response.json();
  return data.data.map((item: { embedding: number[] }) => item.embedding);
}
```

### Deployment

```bash
# Set secrets
supabase secrets set OPENAI_API_KEY=sk-...

# Deploy function
supabase functions deploy process-document-v2 --no-verify-jwt

# Enable in Express
# Add to .env: USE_EDGE_FUNCTION_PROCESSING=true
```

### Pros

- Isolated memory per invocation
- Auto-scaling built-in
- No additional infrastructure
- Deno runtime (modern, secure)
- Background processing with `waitUntil()`

### Cons

- Wall clock limit (150s free, 400s paid)
- CPU time limit (2s)
- Memory limit (256MB free, 512MB paid)
- Debugging can be challenging
- Cold starts add latency

### Limits Reference

| Resource | Free Plan | Pro Plan |
|----------|-----------|----------|
| Wall Clock Time | 150s | 400s |
| CPU Time | 2s | 2s |
| Memory | 256MB | 512MB |
| Function Size | 20MB | 20MB |
| Request Body | 6MB | 6MB |

### Best For

- Supabase-native deployments
- Moderate document sizes
- When you want to avoid additional infrastructure
- Serverless-first architectures

---

## Comparison Matrix

| Criteria | AI Extraction | BullMQ Queue | Worker Threads | Unstructured.io | Edge Functions |
|----------|---------------|--------------|----------------|-----------------|----------------|
| **Setup Complexity** | Low | Medium | Medium | Low-Medium | Low |
| **Memory Safety** | Excellent | Excellent | Good | Excellent | Good |
| **Horizontal Scaling** | N/A (API) | Excellent | Poor | N/A (API) | Good |
| **Cost (Low Volume)** | $5-20/mo | $5-10/mo | $0 | $0-10/mo | $0 |
| **Cost (High Volume)** | $50-500/mo | $20-50/mo | $0 | $100-1000/mo | $25/mo |
| **Latency** | 10-60s | 2-10s | 2-5s | 10-120s | 3-10s |
| **Complex PDFs** | Excellent | Good | Good | Excellent | Good |
| **OCR Support** | Yes | Manual | Manual | Yes | No |
| **Infrastructure** | None | Redis | None | Optional Docker | None |
| **Debugging** | Easy | Medium | Medium | Easy | Hard |

---

## Recommendation

### For IA Near Me Platform

Given the requirements (insurance agent documents, moderate volume, need for reliability):

#### Primary Recommendation: AI-Based Extraction

1. **Simplest path forward** - No system dependencies
2. **Best quality** - Claude/Gemini understand document structure
3. **Future-proof** - Can extract structured data, not just text
4. **Serverless-compatible** - Works in Edge Functions

#### Fallback: BullMQ Queue

If AI extraction costs are too high for volume:

1. **Keep Poppler** - It works, just needs isolation
2. **Add Redis** - Render/Railway offer cheap Redis
3. **Worker isolation** - Crashes don't affect API
4. **Progress tracking** - Better UX for large documents

### Implementation Priority

1. **Quick Win (Today):** Apply the O(n²) fixes already made
2. **Short Term (This Week):** Implement AI extraction Edge Function
3. **Medium Term (This Month):** Add BullMQ if volume justifies
4. **Long Term:** Consider Unstructured.io for complex document types

---

## Migration Path

### From Current → AI Extraction

```typescript
// Feature flag for gradual rollout
const useAIExtraction = process.env.USE_AI_EXTRACTION === 'true';

if (useAIExtraction) {
  await triggerAIExtractionEdgeFunction(documentId, filePath, fileType);
} else {
  await processDocumentLocally(documentId, buffer, fileType);
}
```

### Testing Strategy

1. Upload same document with both methods
2. Compare extracted text quality
3. Compare chunk counts and content
4. Measure processing time and cost
5. Verify RAG retrieval quality

---

## Appendix: Reference Implementation

The `agency-cfo-bot` project at `/Users/samruben/agency-cfo-bot` contains a working implementation of AI-based extraction using Gemini. Key files:

| File | Purpose |
|------|---------|
| `supabase/functions/parse-document/index.ts` | Main Edge Function |
| `supabase/functions/parse-document/prompts.ts` | AI extraction prompts |
| `supabase/functions/parse-document/normalizer.ts` | Data normalization |
| `supabase/functions/parse-document/schemas.ts` | Zod validation schemas |
| `src/hooks/useDocumentUpload.ts` | Frontend upload hook |

Total: ~4,400 lines of production-tested document processing code.
