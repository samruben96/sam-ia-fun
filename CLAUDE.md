# IA Near Me - AI Chat & Call Handling Platform

## Supabase Project (REQUIRED)

**ALWAYS use this Supabase project for all database operations:**

| Setting | Value |
|---------|-------|
| Project ID | `oncdgvdokmbjhofhtdfq` |
| Project Name | Sam-IA |
| Region | us-west-2 |
| API URL | `https://oncdgvdokmbjhofhtdfq.supabase.co` |
| Database Host | `db.oncdgvdokmbjhofhtdfq.supabase.co` |

> **Do NOT use any other Supabase project in this repository.**

## Subagent Usage (MANDATORY)

> **CRITICAL:** You MUST use the appropriate subagent for EVERY task that matches their triggers. This is NOT optional. Subagents are located in `.claude/agents/`.

### Trigger Keywords → Required Subagent

| When User Message Contains | YOU MUST USE |
|---------------------------|--------------|
| "component", "UI", "React", "styling", "hook", "page", "form", "button", "modal", "responsive", "a11y", "ARIA" | **frontend-developer** |
| "API endpoint", "server", "backend", "route", "middleware", "auth", "service", "webhook", "Express" | **backend-developer** |
| "SQL", "query", "migration", "schema", "table", "index", "database design", "CTEs", "window functions" | **sql-pro** |
| "slow query", "query optimization", "execution plan", "indexing strategy", "database performance" | **database-optimizer** |
| "TypeScript", "type safety", "tsconfig", "generics", "advanced types", "type-safe API", "branded types" | **typescript-pro** |
| "React 18", "advanced patterns", "SSR", "server components", "Suspense", "state management" | **react-specialist** |
| "API design", "REST design", "GraphQL", "OpenAPI", "pagination", "API versioning", "endpoint patterns" | **api-designer** |
| "real-time", "WebSocket", "Socket.IO", "chat", "live notifications", "streaming", "LiveKit" | **websocket-engineer** |
| "refactor", "clean up", "code smell", "reduce complexity", "design pattern", "technical debt" | **refactoring-specialist** |
| "review code", "pull request", "audit", "security check", "code quality" | **code-reviewer** |
| "state sync", "context sharing", "shared data", "cache strategy" | **context-manager** |
| complex task with 3+ independent parts | **multi-agent-coordinator** |
| need to assemble agent teams, task decomposition | **agent-organizer** |

### All Available Subagents (13 Total)

| Agent | Purpose | Trigger Keywords |
|-------|---------|------------------|
| `frontend-developer` | React components, hooks, pages, forms, styling, accessibility | component, UI, React, form, styling, a11y |
| `backend-developer` | Express routes, services, middleware, API logic, auth | API, backend, route, middleware, auth, server |
| `sql-pro` | SQL queries, migrations, schema design, database work | SQL, migration, schema, query, table |
| `database-optimizer` | Query optimization, indexing, execution plans, DB performance | slow query, optimization, index, performance |
| `typescript-pro` | Advanced TypeScript, type safety, build optimization | TypeScript, types, tsconfig, generics |
| `react-specialist` | Advanced React patterns, SSR, server components, state | React 18, SSR, Suspense, advanced patterns |
| `api-designer` | API architecture, OpenAPI specs, REST/GraphQL design | API design, OpenAPI, pagination, versioning |
| `websocket-engineer` | Real-time features, WebSocket, Socket.IO, LiveKit | real-time, WebSocket, chat, streaming |
| `refactoring-specialist` | Code improvement, complexity reduction, design patterns | refactor, clean up, code smell, technical debt |
| `code-reviewer` | Code reviews, security audits, quality checks | review, audit, PR, security check |
| `context-manager` | State synchronization, context sharing across agents | state sync, shared data, context |
| `multi-agent-coordinator` | Orchestrate 3+ agents, complex workflows, parallel execution | multi-agent, complex workflow, parallel |
| `agent-organizer` | Assemble optimal agent teams, task decomposition | team assembly, task decomposition |

### Concurrent Execution Rules (REQUIRED)

1. **ALWAYS parallelize independent work** - If frontend and backend changes are independent, launch BOTH agents in the SAME message
2. **Single message, multiple agents** - Use ONE response with multiple Task tool calls, NOT sequential messages
3. **Example pattern:**
   ```
   Task 1: frontend-developer → Build chat component
   Task 2: backend-developer → Build chat API endpoint
   Task 3: sql-pro → Create migration for chat tables
   ```
   All three MUST be in ONE message if they don't depend on each other.

4. **Chain dependent work** - Only run sequentially if there's a real dependency
5. **Use agent-organizer** - For complex features touching 3+ domains, use agent-organizer FIRST to plan coordination

### When NOT to use subagents (Only these exceptions)
- Simple single-line fixes or typos
- Reading a known file path
- Answering direct questions about code you've already read

## Project Overview

**Client:** IA Near Me (insurance agent directory platform)
**Phase:** Phase 1 - AI Chat + Call Handling
**Primary Focus:** Agent Chat System (each agent gets their own AI assistant)

## Architecture

### Three Chat Types
1. **Client Chat** - General IA Near Me support for insurance seekers
2. **Agent Chat** ⭐ **PRIMARY FOCUS** - Personalized AI assistant per agent
3. **Agency Chat** - Admin chat for agencies managing multiple agents

### Agent Chat Features
- Personalized Claude-powered assistant for each agent
- Context layers: Base IA Near Me knowledge + Agency docs + Agent customizations
- RAG with uploaded documents (PDFs, carrier guides, etc.)
- Web scraping for company URL context
- Custom instructions per agent
- Conversation memory with semantic search

## Tech Stack

| Layer | Technology | Deployment |
|-------|------------|------------|
| Frontend | React 18+ with Vite | Vercel |
| Backend API | Express.js / Node.js | Render |
| AI/LLM | Claude API (Anthropic) | - |
| Voice | LiveKit + LiveKit Agents (Python) | Render |
| STT | Deepgram (via LiveKit) | - |
| TTS | ElevenLabs or Cartesia (via LiveKit) | - |
| Database | PostgreSQL | Supabase |
| Vector Store | Supabase pgvector | Supabase |
| Auth | Supabase Auth | Supabase |
| File Storage | Supabase Storage | Supabase |

## Project Structure

```
ia-near-me/
├── client/                     # React frontend (Vite)
│   ├── src/
│   │   ├── components/
│   │   │   ├── chat/           # Chat UI components
│   │   │   ├── voice/          # Voice UI components
│   │   │   ├── dashboard/      # Dashboard components
│   │   │   └── ui/             # Shared UI (shadcn)
│   │   ├── pages/
│   │   │   ├── auth/           # Login/signup
│   │   │   ├── dashboard/      # Agent & agency dashboards
│   │   │   ├── chat/           # Text chat interfaces
│   │   │   └── voice/          # Voice chat interface
│   │   ├── hooks/
│   │   ├── lib/
│   │   ├── stores/             # Zustand stores
│   │   ├── types/
│   │   └── App.tsx
│   └── vite.config.ts
│
├── server/                     # Express backend (Render)
│   ├── src/
│   │   ├── routes/
│   │   │   ├── chat.ts         # Chat endpoints
│   │   │   ├── context.ts      # Document/scraping endpoints
│   │   │   ├── agents.ts       # Agent endpoints
│   │   │   ├── voice.ts        # LiveKit token generation
│   │   │   └── webhooks.ts     # LiveKit webhooks
│   │   ├── services/
│   │   │   ├── ai.ts           # Claude integration
│   │   │   ├── rag.ts          # RAG pipeline
│   │   │   ├── documents.ts    # Doc processing
│   │   │   └── scraper.ts      # Web scraping
│   │   ├── middleware/
│   │   └── lib/
│   └── package.json
│
├── livekit-agent/              # LiveKit Voice Agent (Python)
│   ├── agent.py                # Main voice agent
│   ├── prompts.py              # System prompts for voice
│   ├── tools.py                # Function calling tools
│   ├── requirements.txt
│   └── Dockerfile
│
├── supabase/
│   ├── migrations/
│   └── functions/
│       └── process-document/   # Edge Function for document processing
│
└── package.json                # Workspace root
```

## API Routes

All routes prefixed with `/api/ia-me/`

### Chat
- `POST /chat/message` - Send message, stream response (SSE)
- `GET /chat/conversations` - List conversations
- `GET /chat/conversations/:id` - Get conversation with messages
- `DELETE /chat/conversations/:id` - Delete conversation

### Context
- `POST /context/documents` - Upload document
- `GET /context/documents` - List documents
- `DELETE /context/documents/:id` - Delete document
- `POST /context/scrape` - Scrape URL for context
- `PUT /context/instructions` - Update custom instructions

### Agents
- `GET /agents/me` - Get current agent
- `PUT /agents/me` - Update agent settings

### Voice (LiveKit)
- `POST /voice/token` - Generate LiveKit room token
- `GET /voice/calls` - List call history
- `GET /voice/calls/:id` - Get call details + transcript

### Webhooks
- `POST /webhooks/livekit` - LiveKit event webhooks

## Database Schema

### Core Tables
- `agencies` - Organizations with settings, branding, custom instructions
- `agents` - Belong to agencies, have profiles and custom instructions
- `conversations` - Chat sessions (text + voice)
- `messages` - Individual messages in conversations
- `documents` - Uploaded files with embeddings for RAG
- `knowledge_base` - Scraped content with embeddings
- `chat_contexts` - Personalization data per agent/agency
- `call_logs` - LiveKit call records and transcripts

## Key Implementation Notes

### Chat Streaming
- Use Server-Sent Events (SSE) for Claude streaming responses
- Dynamic system prompt: base + agency context + agent context
- RAG retrieval from documents/knowledge_base before generating response

### RAG Pipeline
1. Document upload → chunking (recursive text splitter)
2. Generate embeddings (OpenAI text-embedding-3-small or Voyage)
3. Store in pgvector
4. Query with similarity search + reranking

### Voice AI (LiveKit)
- Python agent using `livekit-agents` SDK
- Deepgram for STT, Claude for LLM, ElevenLabs for TTS
- SIP trunk integration for phone calls
- Call transcripts stored for review

## Development Commands

```bash
# Install all dependencies
npm install

# Run development (all services)
npm run dev

# Run individual services
npm run dev:client      # Frontend on :5173
npm run dev:server      # Backend on :3001

# LiveKit agent
cd livekit-agent
python agent.py dev
```

## Environment Variables

See `.env.example` files in each directory for required variables.

## Coding Standards

- TypeScript strict mode for client and server
- ESLint + Prettier for formatting
- Zod for runtime validation
- Error boundaries in React
- Proper error handling in API routes
- Use async/await, avoid callbacks
- Document complex functions
- Write tests for critical paths

## Document Processing

### Memory-Optimized Processing

Document processing uses O(n) algorithms to avoid memory issues:
- Text cleaning uses array.push() + join() instead of string concatenation
- Chunking uses generators for large files (>100KB)
- Embedding generation uses batch size of 3

**Key files:**
- `/server/src/services/documents.ts` - Main processing logic
- `/server/src/services/rag.ts` - Embedding generation
- `/server/docs/DOCUMENT_PROCESSING.md` - Full documentation

### Edge Function (Optional)

For production workloads, enable Edge Function processing:

```env
USE_EDGE_FUNCTION_PROCESSING=true
```

Deploy the Edge Function:
```bash
supabase secrets set OPENAI_API_KEY=sk-...
supabase functions deploy process-document --no-verify-jwt
```

Benefits:
- Isolated memory per document
- Auto-scaling
- Failure isolation

See `/supabase/functions/process-document/README.md` for details.
