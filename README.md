# IA Near Me - AI Chat & Call Handling Platform

An AI-powered chat and voice assistant platform for insurance agents. Each agent gets a personalized AI assistant with RAG capabilities, custom instructions, and voice call handling.

## Features

- **Agent Chat** - Personalized Claude-powered assistant for each insurance agent
- **RAG Pipeline** - Upload documents (PDFs, DOCX) and scrape URLs for context
- **Custom Instructions** - Per-agent and per-agency customization
- **Voice Calls** - LiveKit-powered real-time voice conversations
- **Conversation Memory** - Semantic search across chat history

## Tech Stack

| Component | Technology |
|-----------|------------|
| Frontend | React 18 + Vite + TypeScript + Tailwind |
| Backend | Express.js + TypeScript |
| AI/LLM | Claude API (Anthropic) |
| Voice | LiveKit + LiveKit Agents (Python) |
| STT | Deepgram |
| TTS | ElevenLabs |
| Database | PostgreSQL (Supabase) |
| Vector Store | pgvector (Supabase) |
| Auth | Supabase Auth |

## Project Structure

```
ia-near-me/
├── client/              # React frontend (Vite)
├── server/              # Express backend
├── livekit-agent/       # Python voice agent
├── supabase/migrations/ # Database schema
├── .claude/agents/      # Specialized AI coding agents
├── CLAUDE.md            # Project context for Claude
└── project-context.md   # Detailed context for coding agents
```

## Quick Start

### Prerequisites

- Node.js 20+
- Python 3.11+
- Supabase account
- Anthropic API key
- OpenAI API key (for embeddings)
- LiveKit Cloud account (for voice features)

### 1. Clone and Install

```bash
git clone <repo-url>
cd ia-near-me
npm install
```

### 2. Environment Setup

```bash
# Copy environment templates
cp client/.env.example client/.env
cp server/.env.example server/.env
cp livekit-agent/.env.example livekit-agent/.env

# Edit each .env file with your credentials
```

### 3. Database Setup

1. Create a Supabase project at [supabase.com](https://supabase.com)
2. Go to SQL Editor and run migrations in order:
   - `supabase/migrations/00001_initial_schema.sql`
   - `supabase/migrations/00002_rls_policies.sql`
   - `supabase/migrations/00003_vector_search_functions.sql`

### 4. Run Development Servers

```bash
# Run both frontend and backend
npm run dev

# Or run individually
npm run dev:client   # Frontend on http://localhost:5173
npm run dev:server   # Backend on http://localhost:3001
```

### 5. Voice Agent (Optional)

```bash
cd livekit-agent
python -m venv venv
source venv/bin/activate  # On Windows: venv\Scripts\activate
pip install -r requirements.txt
python agent.py dev
```

## API Endpoints

All routes prefixed with `/api/ia-me/`

### Chat
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/chat/message` | Send message (SSE streaming) |
| GET | `/chat/conversations` | List conversations |
| GET | `/chat/conversations/:id` | Get conversation |
| DELETE | `/chat/conversations/:id` | Delete conversation |

### Context/Documents
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/context/documents` | Upload document |
| GET | `/context/documents` | List documents |
| DELETE | `/context/documents/:id` | Delete document |
| POST | `/context/scrape` | Scrape URL |
| PUT | `/context/instructions` | Update instructions |

### Voice
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/voice/token` | Get LiveKit token |
| GET | `/voice/calls` | List call history |
| GET | `/voice/calls/:id` | Get call details |

## Development

### Available Scripts

```bash
npm run dev          # Run all services
npm run dev:client   # Frontend only
npm run dev:server   # Backend only
npm run build        # Build all
npm run lint         # Lint all
npm run format       # Format with Prettier
```

### Code Style

- TypeScript strict mode
- ESLint + Prettier
- Zod for runtime validation

## Architecture

### Chat Flow
```
User Message → API → RAG Context Retrieval → Claude Streaming → SSE Response
```

### RAG Pipeline
```
Document Upload → Text Extraction → Chunking → Embedding → pgvector Storage
                                                              ↓
User Query → Embedding → Similarity Search → Context → LLM Response
```

### Voice Flow
```
User → LiveKit Room → Voice Agent (Python)
                          ↓
                    Deepgram STT → Claude LLM → ElevenLabs TTS
                          ↓
                    Audio Response → User
```

## License

Private - IA Near Me

## Support

For issues or questions, contact the development team.
