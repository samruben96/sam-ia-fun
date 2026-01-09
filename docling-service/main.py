"""
Docling Document Processing Microservice

A dedicated service for extracting text from documents using IBM's Docling library.
Deployed on Render to avoid Supabase Edge Function memory/compute limits.

Features:
- PDF, DOCX, PPTX, images extraction
- 97.9% table accuracy with DocLayNet model
- OCR support for scanned documents
- Structure-aware chunking for RAG
- Embedding generation (optional)
"""

import os
import tempfile
import time
from typing import Optional
from contextlib import asynccontextmanager

from fastapi import FastAPI, UploadFile, HTTPException, Query, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import httpx

# Docling imports
from docling.document_converter import DocumentConverter
from docling.chunking import HybridChunker

# OpenAI for embeddings (optional)
try:
    from openai import OpenAI
    OPENAI_AVAILABLE = True
except ImportError:
    OPENAI_AVAILABLE = False


# =============================================================================
# Configuration
# =============================================================================

class Config:
    # Service settings
    MAX_FILE_SIZE_MB = 20
    MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024

    # Chunking settings
    DEFAULT_CHUNK_SIZE = 2000
    DEFAULT_CHUNK_OVERLAP = 200
    MAX_TOKENS_PER_CHUNK = 500

    # Embedding settings
    EMBEDDING_MODEL = "text-embedding-3-small"
    EMBEDDING_DIMENSIONS = 1536
    EMBEDDING_BATCH_SIZE = 10

    # Supported file types
    SUPPORTED_EXTENSIONS = {
        ".pdf", ".docx", ".pptx", ".xlsx",
        ".png", ".jpg", ".jpeg", ".tiff", ".bmp",
        ".html", ".md", ".txt"
    }


# =============================================================================
# Models
# =============================================================================

class ChunkResponse(BaseModel):
    content: str
    index: int
    char_count: int


class ExtractionResponse(BaseModel):
    success: bool
    text: str
    chunks: list[ChunkResponse]
    chunk_count: int
    extraction_method: str
    processing_time_ms: int
    error: Optional[str] = None


class EmbeddingResponse(BaseModel):
    success: bool
    chunks: list[dict]  # content, index, embedding
    error: Optional[str] = None


class HealthResponse(BaseModel):
    status: str
    version: str
    docling_loaded: bool


# =============================================================================
# Global State
# =============================================================================

# Initialize converter lazily to speed up startup
converter: Optional[DocumentConverter] = None
chunker: Optional[HybridChunker] = None
openai_client: Optional["OpenAI"] = None


def get_converter() -> DocumentConverter:
    """Get or create DocumentConverter (lazy initialization)"""
    global converter
    if converter is None:
        print("Initializing DocumentConverter (this may take a moment)...")
        converter = DocumentConverter()
        print("DocumentConverter initialized!")
    return converter


def get_chunker() -> HybridChunker:
    """Get or create HybridChunker"""
    global chunker
    if chunker is None:
        chunker = HybridChunker(max_tokens=Config.MAX_TOKENS_PER_CHUNK)
    return chunker


def get_openai_client() -> Optional["OpenAI"]:
    """Get OpenAI client if available"""
    global openai_client
    if openai_client is None and OPENAI_AVAILABLE:
        api_key = os.getenv("OPENAI_API_KEY")
        if api_key:
            openai_client = OpenAI(api_key=api_key)
    return openai_client


# =============================================================================
# Lifespan
# =============================================================================

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize models on startup"""
    print("Starting Docling service...")
    # Pre-warm the converter (optional, comment out for faster cold starts)
    # get_converter()
    yield
    print("Shutting down Docling service...")


# =============================================================================
# App
# =============================================================================

app = FastAPI(
    title="Docling Document Processing Service",
    description="Extract text and generate chunks from documents for RAG pipelines",
    version="1.0.0",
    lifespan=lifespan
)

# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Configure for production
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# =============================================================================
# Endpoints
# =============================================================================

@app.get("/health", response_model=HealthResponse)
async def health():
    """Health check endpoint"""
    return HealthResponse(
        status="healthy",
        version="1.0.0",
        docling_loaded=converter is not None
    )


@app.post("/extract", response_model=ExtractionResponse)
async def extract_document(
    file: UploadFile,
    chunk_size: int = Query(default=Config.DEFAULT_CHUNK_SIZE, ge=100, le=10000),
    chunk_overlap: int = Query(default=Config.DEFAULT_CHUNK_OVERLAP, ge=0, le=1000),
):
    """
    Extract text from a document and return structured chunks.

    Supports: PDF, DOCX, PPTX, XLSX, images (PNG, JPG, TIFF), HTML, Markdown, TXT

    Returns:
    - Full extracted text (markdown format)
    - Structured chunks ready for embedding generation
    - Processing metadata
    """
    start_time = time.time()

    # Validate file
    if not file.filename:
        raise HTTPException(status_code=400, detail="No filename provided")

    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in Config.SUPPORTED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type: {ext}. Supported: {', '.join(Config.SUPPORTED_EXTENSIONS)}"
        )

    # Read file content
    content = await file.read()

    if len(content) > Config.MAX_FILE_SIZE_BYTES:
        raise HTTPException(
            status_code=400,
            detail=f"File too large. Maximum size: {Config.MAX_FILE_SIZE_MB}MB"
        )

    # Save to temp file (Docling needs file path)
    with tempfile.NamedTemporaryFile(delete=False, suffix=ext) as tmp:
        tmp.write(content)
        tmp_path = tmp.name

    try:
        # Get converter (lazy initialization)
        doc_converter = get_converter()

        # Convert document
        print(f"Processing document: {file.filename} ({len(content)} bytes)")
        result = doc_converter.convert(tmp_path)

        # Export as markdown
        markdown_text = result.document.export_to_markdown()

        if not markdown_text or len(markdown_text.strip()) < 10:
            return ExtractionResponse(
                success=False,
                text="",
                chunks=[],
                chunk_count=0,
                extraction_method="docling",
                processing_time_ms=int((time.time() - start_time) * 1000),
                error="Document contains no extractable text"
            )

        # Chunk the document
        doc_chunker = get_chunker()
        raw_chunks = list(doc_chunker.chunk(result.document))

        # Format chunks
        chunks = [
            ChunkResponse(
                content=str(chunk),
                index=i,
                char_count=len(str(chunk))
            )
            for i, chunk in enumerate(raw_chunks)
        ]

        processing_time_ms = int((time.time() - start_time) * 1000)

        print(f"Extraction complete: {len(chunks)} chunks in {processing_time_ms}ms")

        return ExtractionResponse(
            success=True,
            text=markdown_text,
            chunks=chunks,
            chunk_count=len(chunks),
            extraction_method="docling",
            processing_time_ms=processing_time_ms
        )

    except Exception as e:
        print(f"Extraction error: {str(e)}")
        return ExtractionResponse(
            success=False,
            text="",
            chunks=[],
            chunk_count=0,
            extraction_method="docling",
            processing_time_ms=int((time.time() - start_time) * 1000),
            error=str(e)
        )
    finally:
        # Clean up temp file
        try:
            os.unlink(tmp_path)
        except:
            pass


@app.post("/extract-with-embeddings", response_model=EmbeddingResponse)
async def extract_with_embeddings(
    file: UploadFile,
    chunk_size: int = Query(default=Config.DEFAULT_CHUNK_SIZE, ge=100, le=10000),
):
    """
    Extract document AND generate embeddings in one call.

    Requires OPENAI_API_KEY environment variable.

    Returns chunks with embeddings ready for vector database insertion.
    """
    # First extract
    extraction = await extract_document(file, chunk_size)

    if not extraction.success:
        return EmbeddingResponse(
            success=False,
            chunks=[],
            error=extraction.error
        )

    # Generate embeddings
    client = get_openai_client()
    if not client:
        return EmbeddingResponse(
            success=False,
            chunks=[],
            error="OpenAI API key not configured. Set OPENAI_API_KEY environment variable."
        )

    try:
        chunks_with_embeddings = []

        # Process in batches
        chunk_texts = [c.content for c in extraction.chunks]

        for i in range(0, len(chunk_texts), Config.EMBEDDING_BATCH_SIZE):
            batch = chunk_texts[i:i + Config.EMBEDDING_BATCH_SIZE]

            response = client.embeddings.create(
                model=Config.EMBEDDING_MODEL,
                input=batch,
                dimensions=Config.EMBEDDING_DIMENSIONS
            )

            for j, embedding_data in enumerate(response.data):
                idx = i + j
                chunks_with_embeddings.append({
                    "content": extraction.chunks[idx].content,
                    "index": idx,
                    "embedding": embedding_data.embedding
                })

        return EmbeddingResponse(
            success=True,
            chunks=chunks_with_embeddings
        )

    except Exception as e:
        return EmbeddingResponse(
            success=False,
            chunks=[],
            error=f"Embedding generation failed: {str(e)}"
        )


@app.post("/callback-extract")
async def callback_extract(
    file: UploadFile,
    callback_url: str = Query(..., description="URL to POST results to"),
    document_id: str = Query(..., description="Document ID for callback"),
    background_tasks: BackgroundTasks = None,
):
    """
    Extract document in background and POST results to callback URL.

    Useful for async processing flows where the caller doesn't want to wait.
    """
    async def process_and_callback():
        # Extract
        extraction = await extract_document(file)

        # Send callback
        async with httpx.AsyncClient() as client:
            await client.post(
                callback_url,
                json={
                    "document_id": document_id,
                    "success": extraction.success,
                    "chunk_count": extraction.chunk_count,
                    "processing_time_ms": extraction.processing_time_ms,
                    "error": extraction.error,
                    "chunks": [c.model_dump() for c in extraction.chunks] if extraction.success else []
                },
                timeout=30.0
            )

    background_tasks.add_task(process_and_callback)

    return {"status": "processing", "document_id": document_id}


# =============================================================================
# Run
# =============================================================================

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
