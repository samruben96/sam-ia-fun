# Project Context for Coding Agents

This document provides comprehensive context for AI coding agents working on the IA Near Me platform. Reference this when implementing features or making architectural decisions.

## Project Overview

**IA Near Me** is an AI chat and call handling platform for an insurance agent directory. Phase 1 focuses on building personalized AI assistants for insurance agents.

### Primary Goal
Give each insurance agent their own Claude-powered AI assistant that:
- Knows the agent's specialties, agency, and documents
- Can answer questions using uploaded documents (RAG)
- Handles voice calls with real-time AI responses
- Maintains conversation history with semantic search

### Three Chat Types
1. **Client Chat** - For insurance seekers visiting IA Near Me (general support)
2. **Agent Chat** ⭐ PRIMARY - Each agent's personalized AI assistant
3. **Agency Chat** - Admin interface for agencies managing multiple agents

## Architecture Decisions

### Why These Technologies?

| Choice | Reasoning |
|--------|-----------|
| **React + Vite** | Fast dev experience, modern tooling, easy Vercel deployment |
| **Express.js** | Simple, flexible, good TypeScript support |
| **Supabase** | All-in-one: PostgreSQL, Auth, Storage, pgvector, real-time |
| **Claude (Anthropic)** | Best for nuanced conversations, good streaming support |
| **OpenAI Embeddings** | text-embedding-3-small is cost-effective and performant |
| **LiveKit** | Open-source, supports agents SDK, good React components |
| **SSE over WebSocket** | Simpler for chat streaming, sufficient for our needs |

### Data Flow

```
┌─────────────────────────────────────────────────────────────────┐
│                         CLIENT (React)                          │
├─────────────────────────────────────────────────────────────────┤
│  Chat UI  │  Voice UI  │  Dashboard  │  Document Upload         │
└─────┬─────┴─────┬──────┴──────┬──────┴──────┬───────────────────┘
      │           │             │             │
      │ SSE       │ LiveKit     │ REST        │ REST + Upload
      │           │             │             │
┌─────▼───────────▼─────────────▼─────────────▼───────────────────┐
│                       SERVER (Express)                          │
├─────────────────────────────────────────────────────────────────┤
│  Chat Routes  │  Voice Routes  │  Context Routes  │  Agent Routes│
├─────────────────────────────────────────────────────────────────┤
│  AI Service   │  RAG Service   │  Doc Service     │  Scraper    │
└─────┬─────────┴───────┬────────┴────────┬────────┴──────────────┘
      │                 │                 │
      │ Claude API      │ OpenAI API      │ Supabase
      │                 │ (embeddings)    │
      ▼                 ▼                 ▼
┌─────────────┐  ┌─────────────┐  ┌─────────────────────────────┐
│  Anthropic  │  │   OpenAI    │  │         Supabase            │
│   Claude    │  │ Embeddings  │  │  PostgreSQL + pgvector      │
└─────────────┘  └─────────────┘  │  Auth + Storage             │
                                  └─────────────────────────────┘
```

## Database Schema

### Core Tables

#### `agencies`
- Organizations that contain multiple agents
- Has custom instructions, branding (logo, colors)
- Settings stored as JSONB for flexibility

#### `agents`
- Individual insurance agents (users)
- Linked to `auth.users` via `user_id`
- Has custom instructions, specialties, licenses
- Belongs to an agency

#### `conversations`
- Chat sessions (text or voice)
- Types: 'client', 'agent', 'agency'
- Channels: 'text', 'voice'

#### `messages`
- Individual messages in conversations
- Roles: 'user', 'assistant', 'system'
- Tracks token usage

#### `documents`
- Uploaded files (PDF, DOCX, TXT)
- Status: 'pending', 'processing', 'ready', 'error'
- Linked to agent or agency (or both)

#### `document_chunks`
- Chunked text from documents
- Has embedding vector (1536 dimensions)
- Used for RAG retrieval

#### `knowledge_base`
- Scraped web content
- Has embedding vector
- Tracks source URL and last scraped time

#### `call_logs`
- Voice call records
- Stores transcript, duration, recording URL

### Key Relationships
```
agencies (1) ──→ (N) agents
agents (1) ──→ (N) conversations
conversations (1) ──→ (N) messages
agents (1) ──→ (N) documents
documents (1) ──→ (N) document_chunks
agents (1) ──→ (N) knowledge_base
agents (1) ──→ (N) call_logs
```

## Key Implementation Patterns

### 1. Chat Message Flow

```typescript
// 1. Receive message from client
POST /api/ia-me/chat/message
{
  conversationId: string | null,  // null for new conversation
  content: string
}

// 2. Server processing
async function handleMessage(req, res) {
  // a. Get or create conversation
  // b. Save user message to DB
  // c. Load agent context (agency + agent instructions)
  // d. RAG: Search documents/knowledge_base for relevant context
  // e. Build system prompt with all context
  // f. Stream Claude response via SSE
  // g. Save assistant message to DB
}

// 3. SSE Response format
data: {"content": "Hello"}
data: {"content": ", how"}
data: {"content": " can I help?"}
data: [DONE]
```

### 2. RAG Retrieval Pattern

```typescript
async function getRAGContext(query: string, agentId: string) {
  // 1. Generate embedding for the query
  const embedding = await generateEmbedding(query)

  // 2. Search documents and knowledge base in parallel
  const [docs, kb] = await Promise.all([
    searchDocuments(embedding, agentId),
    searchKnowledgeBase(embedding, agentId)
  ])

  // 3. Combine, sort by similarity, take top 5
  const context = [...docs, ...kb]
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 5)

  // 4. Format as context string
  return context.map(c => `[Source: ${c.source}]\n${c.content}`).join('\n\n')
}
```

### 3. System Prompt Construction

```typescript
function buildSystemPrompt(context: AgentContext): string {
  let prompt = `You are an AI assistant for ${context.agencyName}...`

  // Add RAG context if available
  if (context.ragContext) {
    prompt += `\n\n## Relevant Documents\n${context.ragContext}`
  }

  // Add agency-level instructions
  if (context.agencyInstructions) {
    prompt += `\n\n## Agency Guidelines\n${context.agencyInstructions}`
  }

  // Add agent-specific instructions
  if (context.agentInstructions) {
    prompt += `\n\n## Custom Instructions\n${context.agentInstructions}`
  }

  return prompt
}
```

### 4. Document Processing Pipeline

```typescript
async function processDocument(documentId: string, buffer: Buffer) {
  // 1. Update status to 'processing'
  await updateDocumentStatus(documentId, 'processing')

  // 2. Extract text based on file type
  const text = await extractText(buffer, fileType)

  // 3. Chunk the text (1000 chars, 200 overlap)
  const chunks = chunkText(text, 1000, 200)

  // 4. Generate embeddings and store chunks
  for (const [i, chunk] of chunks.entries()) {
    const embedding = await generateEmbedding(chunk)
    await storeChunk(documentId, chunk, i, embedding)
  }

  // 5. Update status to 'ready'
  await updateDocumentStatus(documentId, 'ready', chunks.length)
}
```

### 5. LiveKit Voice Integration

```python
# Python agent pattern
async def entrypoint(ctx: JobContext):
    # 1. Connect to room
    await ctx.connect(auto_subscribe=AutoSubscribe.AUDIO_ONLY)

    # 2. Load context from database based on room name
    # Room name format: agent_{agent_id}_{session_id}
    context = await load_agent_context(ctx.room.name)

    # 3. Build system prompt
    system_prompt = build_voice_prompt(context)

    # 4. Create voice assistant
    assistant = VoiceAssistant(
        vad=silero.VAD.load(),
        stt=deepgram.STT(),
        llm=anthropic.LLM(model="claude-sonnet-4-20250514"),
        tts=elevenlabs.TTS(),
        chat_ctx=initial_ctx,
    )

    # 5. Start and greet
    assistant.start(ctx.room)
    await assistant.say("Hello! How can I help you today?")
```

## File Locations Quick Reference

### Frontend (client/src/)
| Path | Purpose |
|------|---------|
| `components/chat/` | Chat UI components |
| `components/voice/` | Voice call UI |
| `components/dashboard/` | Admin dashboard |
| `components/ui/` | Shared UI (shadcn style) |
| `pages/` | Route pages |
| `hooks/` | Custom React hooks |
| `lib/api.ts` | API client functions |
| `lib/supabase.ts` | Supabase client |
| `lib/livekit.ts` | LiveKit helpers |
| `stores/` | Zustand state stores |
| `types/database.ts` | TypeScript types for DB |

### Backend (server/src/)
| Path | Purpose |
|------|---------|
| `routes/chat.ts` | Chat endpoints |
| `routes/context.ts` | Document/scrape endpoints |
| `routes/agents.ts` | Agent profile endpoints |
| `routes/voice.ts` | LiveKit token generation |
| `routes/webhooks.ts` | LiveKit webhooks |
| `services/ai.ts` | Claude integration |
| `services/rag.ts` | RAG pipeline |
| `services/documents.ts` | Document processing |
| `services/scraper.ts` | Web scraping |
| `middleware/auth.ts` | JWT verification |
| `lib/` | Client initializations |

### Voice Agent (livekit-agent/)
| Path | Purpose |
|------|---------|
| `agent.py` | Main voice agent |
| `prompts.py` | System prompt builder |
| `tools.py` | Function calling tools |

## Common Tasks for Agents

### Implementing a New Feature
1. Check if similar pattern exists in codebase
2. Start with database schema if needed
3. Implement backend route + service
4. Add frontend component + API call
5. Test end-to-end

### Adding a New API Endpoint
1. Add route in appropriate `server/src/routes/*.ts`
2. Implement service logic if complex
3. Add auth middleware if needed
4. Add corresponding function in `client/src/lib/api.ts`
5. Add TypeScript types if new data shapes

### Modifying Database Schema
1. Create new migration in `supabase/migrations/`
2. Update `client/src/types/database.ts`
3. Update RLS policies if needed
4. Test with actual Supabase instance

## Environment Variables Reference

### Client (.env)
```
VITE_API_URL          # Backend URL
VITE_SUPABASE_URL     # Supabase project URL
VITE_SUPABASE_ANON_KEY # Supabase anon key
VITE_LIVEKIT_URL      # LiveKit server URL
```

### Server (.env)
```
PORT                  # Server port (3001)
CLIENT_URL            # Frontend URL for CORS
SUPABASE_URL          # Supabase project URL
SUPABASE_SERVICE_ROLE_KEY # Service role key (bypasses RLS)
DATABASE_URL          # Direct PostgreSQL connection
ANTHROPIC_API_KEY     # Claude API key
OPENAI_API_KEY        # For embeddings
LIVEKIT_API_KEY       # LiveKit credentials
LIVEKIT_API_SECRET
LIVEKIT_URL
```

## Gotchas and Tips

1. **SSE Streaming**: Use `res.write()` not `res.send()` for streaming
2. **pgvector**: Use `<=>` operator for cosine distance (lower = more similar)
3. **Supabase RLS**: Backend uses service role key to bypass RLS
4. **LiveKit Rooms**: Room names should encode agent ID for context loading
5. **Embeddings**: OpenAI text-embedding-3-small outputs 1536 dimensions
6. **Claude Streaming**: Use `anthropic.messages.stream()` for streaming
7. **File Uploads**: Use multer middleware, store in Supabase Storage
8. **Auth Flow**: Supabase Auth → JWT → Verify in middleware → Attach user to req

## Current Implementation Status

See `TODO.md` for detailed implementation tracking.

**Completed:**
- Project structure
- Database schema + migrations
- Basic route stubs
- Service implementations
- Client/server configuration

**Next Priority:**
- Chat message endpoint with streaming
- Basic chat UI
- Document upload flow
- RAG retrieval integration
