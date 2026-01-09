# Docling Document Processing Service

A dedicated microservice for extracting text from documents using IBM's Docling library.

## Why a Separate Service?

Supabase Edge Functions have strict memory (128MB) and CPU limits that cause document processing to fail. This service runs on Render with 2GB+ RAM and no CPU restrictions.

## Features

- **PDF extraction** with 97.9% table accuracy
- **OCR support** for scanned documents
- **Multi-format**: PDF, DOCX, PPTX, XLSX, images
- **Structure-aware chunking** for RAG pipelines
- **Optional embedding generation** (or let Express handle it)

## Local Development

```bash
# Create virtual environment
python -m venv venv
source venv/bin/activate  # or `venv\Scripts\activate` on Windows

# Install dependencies
pip install -r requirements.txt

# Run service
uvicorn main:app --reload --port 8000
```

## API Endpoints

### `GET /health`
Health check endpoint.

### `POST /extract`
Extract text from a document and return chunks.

**Request:**
- `file`: Uploaded file (multipart/form-data)
- `chunk_size`: Target chunk size (default: 2000)
- `chunk_overlap`: Overlap between chunks (default: 200)

**Response:**
```json
{
  "success": true,
  "text": "Full markdown text...",
  "chunks": [
    {"content": "Chunk 1...", "index": 0, "char_count": 1850},
    {"content": "Chunk 2...", "index": 1, "char_count": 1920}
  ],
  "chunk_count": 2,
  "extraction_method": "docling",
  "processing_time_ms": 5420
}
```

### `POST /extract-with-embeddings`
Extract and generate OpenAI embeddings in one call.

Requires `OPENAI_API_KEY` environment variable.

## Deploy to Render

1. Connect your GitHub repo to Render
2. Create a new "Blueprint" deployment
3. Select `docling-service/render.yaml`
4. Set `OPENAI_API_KEY` in environment variables (optional)
5. Deploy!

Or deploy manually:
1. Create new "Web Service" on Render
2. Select Docker runtime
3. Set root directory to `docling-service`
4. Use "Standard" plan (2GB RAM minimum)
5. Set health check path to `/health`

## Resource Requirements

| Setting | Minimum | Recommended |
|---------|---------|-------------|
| RAM | 2GB | 4GB |
| CPU | 1 core | 2 cores |
| Disk | 5GB | 10GB |

First request will be slow (~30s) as models are loaded. Subsequent requests are faster.

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `PORT` | No | Service port (default: 8000) |
| `OPENAI_API_KEY` | No | For embedding generation |

## Supported File Types

- PDF (including scanned with OCR)
- DOCX, PPTX, XLSX
- PNG, JPG, JPEG, TIFF, BMP
- HTML, Markdown, TXT
