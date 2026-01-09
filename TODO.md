# IA Near Me - Implementation Tracker

## Phase 1: AI Chat + Call Handling

### Legend
- [ ] Not started
- [~] In progress (stub/partial)
- [x] Completed

---

## 1. Project Setup

### Infrastructure
- [x] Create monorepo structure
- [x] Create CLAUDE.md project documentation
- [x] Create specialized subagent prompts
- [x] Initialize client (React + Vite + TypeScript)
- [x] Initialize server (Express + TypeScript)
- [~] Initialize livekit-agent (Python) - structure exists
- [x] Configure root package.json with workspaces
- [x] Setup ESLint + Prettier
- [x] Configure TypeScript (strict mode)

### Supabase Setup
- [x] Create Supabase project (oncdgvdokmbjhofhtdfq)
- [x] Enable pgvector extension
- [x] Create database migrations
- [x] Configure Auth (email + password)
- [~] Setup Storage buckets
- [x] Configure Row Level Security (RLS)
- [x] Auto-create agent trigger on signup

---

## 2. Database Schema

### Core Tables
- [x] `agencies` table + RLS policies
- [x] `agents` table + RLS policies
- [x] `conversations` table + RLS policies
- [x] `messages` table + RLS policies
- [x] `documents` table + embeddings column
- [x] `document_chunks` table + embeddings
- [x] `knowledge_base` table + embeddings column
- [x] `chat_contexts` table
- [x] `call_logs` table

### Indexes
- [x] Vector similarity indexes (pgvector)
- [x] Foreign key indexes
- [ ] Query optimization indexes (as needed)

---

## 3. Backend API (Express)

### Core Setup
- [x] Express server with TypeScript
- [x] Supabase client integration
- [x] Auth middleware (JWT verification)
- [x] Optional auth middleware
- [x] Rate limiting middleware
- [x] Error handling middleware
- [x] CORS configuration
- [x] Request logging

### Chat Routes (`/api/ia-me/chat`)
- [x] `POST /message` - Send message with SSE streaming
- [x] `GET /conversations` - List user conversations
- [x] `GET /conversations/:id` - Get conversation detail
- [x] `DELETE /conversations/:id` - Delete conversation

### Context Routes (`/api/ia-me/context`) - STUBS ONLY
- [~] `POST /documents` - Upload document (stub - notImplemented)
- [~] `GET /documents` - List documents (stub)
- [~] `DELETE /documents/:id` - Delete document (stub - notImplemented)
- [~] `POST /scrape` - Scrape URL (stub - notImplemented)
- [~] `PUT /instructions` - Update custom instructions (stub - notImplemented)

### Agent Routes (`/api/ia-me/agents`)
- [x] `GET /me` - Get current agent (auto-creates if missing)
- [x] `PUT /me` - Update agent settings + onboarding_completed

### Voice Routes (`/api/ia-me/voice`) - PARTIAL
- [x] `POST /token` - Generate LiveKit token
- [~] `GET /calls` - List call history (stub)
- [~] `GET /calls/:id` - Get call details (stub - notImplemented)

### Webhook Routes (`/api/ia-me/webhooks`)
- [~] `POST /livekit` - LiveKit webhooks (partial)

---

## 4. Services

### AI Service (`services/ai.ts`)
- [x] Claude client initialization
- [x] Streaming message generation
- [x] Dynamic system prompt builder
- [ ] Tool/function calling support

### RAG Service (`services/rag.ts`)
- [x] Embedding generation function
- [x] Vector similarity search function
- [~] Context retrieval pipeline (code exists, not wired to routes)
- [ ] Reranking (optional)

### Document Service (`services/documents.ts`)
- [x] PDF parsing function (code exists)
- [x] DOCX parsing function (code exists)
- [x] Text chunking function
- [~] Full processing pipeline (not wired to routes)

### Scraper Service (`services/scraper.ts`)
- [~] URL content extraction (code exists, not wired)
- [~] HTML to markdown conversion
- [~] Chunking + embedding

---

## 5. Frontend (React + Vite)

### Core Setup
- [x] Vite + React + TypeScript config
- [x] Tailwind CSS + shadcn/ui setup
- [x] React Router configuration
- [x] Supabase client setup
- [x] API client (fetchWithAuth)
- [x] Zustand stores (chatStore)

### Auth Pages
- [x] Login page
- [x] Signup page
- [x] Auth callback handler
- [x] Protected route wrapper
- [x] Session validation (handles deleted users)

### Onboarding
- [x] `AgentOnboarding.tsx` - Profile setup page
- [x] `AgentProfileForm.tsx` - Form with specialties
- [x] `OnboardingGuard.tsx` - Route protection
- [x] `useOnboarding.ts` - Status hook with caching
- [x] Session storage for redirect loop prevention

### Chat Components
- [x] `ChatContainer.tsx` - Main chat wrapper
- [x] `MessageList.tsx` - Scrollable message list
- [x] `MessageBubble.tsx` - Individual message
- [x] `ChatInput.tsx` - Input with send button
- [x] `ConversationSidebar.tsx` - Conversation list
- [x] `StreamingIndicator.tsx` - Typing indicator
- [x] Streaming response handler (SSE)

### Voice Components - NOT STARTED
- [ ] `VoiceChat.tsx` - LiveKit room wrapper
- [ ] `CallControls.tsx` - Mute, hangup, etc.
- [ ] `TranscriptView.tsx` - Real-time transcript
- [ ] Voice activity visualizer

### Dashboard Components - NOT STARTED
- [ ] Agent settings form
- [ ] Document upload/list UI
- [ ] Custom instructions editor
- [ ] Usage analytics display
- [ ] Conversation history viewer

### Hooks
- [x] `useChat.ts` - Chat state + SSE handling
- [ ] `useLiveKit.ts` - LiveKit room connection
- [x] `useAuth.ts` - Auth state (AuthContext)
- [x] `useOnboarding.ts` - Onboarding status
- [ ] `useDocuments.ts` - Document management

---

## 6. LiveKit Voice Agent (Python)

### Core Setup
- [~] Python project structure exists
- [ ] Deepgram STT integration
- [ ] Claude LLM integration
- [ ] ElevenLabs TTS integration
- [ ] Dockerfile for deployment

### Agent Logic
- [~] Main entrypoint (`agent.py`) - basic structure
- [ ] System prompts (`prompts.py`)
- [ ] Function tools (`tools.py`)
- [ ] Context loading from database
- [ ] Call transcript saving

### Deployment
- [ ] Render deployment config
- [ ] Environment variables
- [ ] Health check endpoint

---

## 7. Integration & Testing

### Integration
- [x] End-to-end chat flow testing
- [ ] Voice call flow testing
- [ ] Document upload + RAG retrieval
- [x] Auth flow testing
- [x] Onboarding flow testing

### Performance
- [x] SSE streaming optimization
- [ ] Vector search performance tuning
- [ ] Connection pooling

### Security
- [x] Input sanitization (Zod validation)
- [x] Rate limiting verification
- [x] RLS policy testing
- [x] API key protection

---

## 8. Deployment

### Vercel (Frontend)
- [ ] Configure build settings
- [ ] Environment variables
- [ ] Custom domain (if any)

### Render (Backend + LiveKit Agent)
- [ ] Express server deployment
- [ ] LiveKit agent deployment
- [ ] Environment variables
- [ ] Health checks

### LiveKit Cloud
- [ ] Project configuration
- [ ] SIP trunk setup (for phone)
- [ ] Webhook configuration

---

## Recent Changes (2026-01-08)

### Completed This Session
- [x] Fixed "Agent ID is required" error
- [x] Fixed "You can only access your own conversations" error
- [x] Implemented auto-create agent on signup (database trigger)
- [x] Added `onboarding_completed` column to agents table
- [x] Created complete onboarding flow (pages, forms, guards)
- [x] Fixed onboarding redirect loop (session caching)
- [x] Fixed stale auth session handling
- [x] Updated validation schemas for all agent fields
- [x] Added debug logging to agent routes

### Key Architecture Decisions
- Frontend does NOT pass agentId for authenticated requests
- Backend resolves agentId from JWT via auth middleware
- Session storage prevents onboarding redirect loops
- Database trigger ensures agent record exists on signup

---

## What's Actually Working

| Feature | Status |
|---------|--------|
| User signup/login | ✅ Working |
| Agent auto-creation | ✅ Working |
| Onboarding flow | ✅ Working |
| Text chat with Claude | ✅ Working |
| SSE streaming responses | ✅ Working |
| Conversation history | ✅ Working |
| Document upload | ❌ Stub only |
| URL scraping | ❌ Stub only |
| Voice calls | ❌ Not implemented |
| Dashboard UI | ❌ Not started |

---

## Priority Order (Updated)

1. ~~Project Setup~~ ✅
2. ~~Database Schema~~ ✅
3. ~~Backend Core~~ ✅
4. ~~Chat API~~ ✅
5. ~~Frontend Chat~~ ✅
6. ~~Onboarding~~ ✅
7. **Document Upload** - Wire up existing services to routes
8. **Dashboard UI** - Settings, documents, analytics
9. **Voice AI** - LiveKit agent + call UI
10. **Testing** - Integration + performance
11. **Deployment** - Production setup

---

## Notes

- Focus on Agent Chat first (primary use case) ✅
- Use SSE for streaming (simpler than WebSocket for chat) ✅
- Document/RAG services have code but routes are stubs
- Dashboard and Voice component directories are empty
- See `CHANGELOG-2026-01-08.md` for detailed session changes
