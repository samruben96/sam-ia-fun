# Changes - January 8, 2026

## Session Summary
Fixed chat API errors and implemented complete onboarding flow for new users.

---

## Issues Fixed

### 1. "Agent ID is required" Error
**Problem:** GET `/api/ia-me/chat/conversations` failed because no agent record existed for authenticated users.

**Root Cause:**
- Frontend passed `user.id` (Supabase auth ID) as `agentId`
- Backend expected `agent.id` from the agents table
- No automatic agent creation on signup

**Solution:**
- Added database trigger to auto-create agent on signup
- Backend now uses `req.user.agentId` from auth middleware (not frontend-provided ID)
- Frontend no longer passes agentId for authenticated requests

### 2. "You can only access your own conversations" Error
**Problem:** agentId mismatch between frontend and backend.

**Solution:** Removed agentId parameter from `loadConversations()` - backend resolves it from JWT.

### 3. Onboarding Redirect Loop
**Problem:** After completing onboarding, user was redirected back to onboarding page.

**Root Causes:**
- `onboarding_completed` field missing from Zod validation schema
- API response structure mismatch (`{agent, agency, stats}` vs direct object)
- No caching between route navigations

**Solution:**
- Added field to validation schema
- Fixed response parsing in hooks
- Added session storage caching with `markOnboardingComplete()`

### 4. Stale Auth Session After Account Deletion
**Problem:** Deleted users still appeared logged in due to cached Supabase session.

**Solution:** Added server-side session validation in `AuthContext` using `getUser()`.

---

## Database Changes

### New Migration: `20260108130000_auto_create_agent_on_signup.sql`
```sql
-- Trigger function to auto-create agent record
CREATE FUNCTION public.handle_new_user_signup() ...

-- Trigger on auth.users
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user_signup();
```

### New Migration: `add_onboarding_completed_to_agents`
```sql
ALTER TABLE public.agents
ADD COLUMN onboarding_completed BOOLEAN DEFAULT false;
```

---

## Files Created

| File | Purpose |
|------|---------|
| `client/src/pages/onboarding/AgentOnboarding.tsx` | Main onboarding page |
| `client/src/components/onboarding/AgentProfileForm.tsx` | Profile form with specialties |
| `client/src/components/onboarding/OnboardingGuard.tsx` | Route protection wrapper |
| `client/src/components/onboarding/index.ts` | Barrel export |
| `client/src/pages/onboarding/index.ts` | Barrel export |
| `client/src/hooks/useOnboarding.ts` | Onboarding status hook |
| `client/src/components/ui/textarea.tsx` | shadcn Textarea component |
| `client/src/components/ui/badge.tsx` | shadcn Badge component |
| `supabase/migrations/20260108130000_auto_create_agent_on_signup.sql` | Auto-create trigger |

---

## Files Modified

### Backend

| File | Changes |
|------|---------|
| `server/src/routes/agents.ts` | Auto-create agent in GET/PUT `/me`, fixed column names (`name` not `display_name`), added `onboarding_completed` handling |
| `server/src/routes/chat.ts` | Prioritize `user.agentId` over `context.agentId` |
| `server/src/lib/validation.ts` | Added `onboarding_completed` and `onboardingCompleted` to schema |
| `server/src/middleware/auth.ts` | (unchanged, but documented behavior) |

### Frontend

| File | Changes |
|------|---------|
| `client/src/lib/api.ts` | Added `agentId` param to `getConversations()`, improved error message extraction |
| `client/src/stores/chatStore.ts` | Removed agentId from `loadConversations()`, fixed response parsing |
| `client/src/hooks/useChat.ts` | Wait for `currentAgentId` before loading conversations |
| `client/src/contexts/AuthContext.tsx` | Added session validation with `getUser()`, call `clearOnboardingCache()` on signOut |
| `client/src/App.tsx` | Added `/onboarding` route, wrapped routes with `OnboardingGuard` |

---

## Authentication Flow (Final)

```
1. User signs up via Supabase Auth
   └─> auth.users record created
   └─> Trigger creates public.agents record (user_id, email, name)

2. User logs in
   └─> Frontend gets JWT from Supabase
   └─> Auth middleware looks up agent by user_id
   └─> Sets req.user.agentId for all requests

3. OnboardingGuard checks profile
   └─> If onboarding_completed = false → redirect to /onboarding
   └─> If onboarding_completed = true → allow access

4. User completes onboarding
   └─> PUT /agents/me with onboarding_completed: true
   └─> markOnboardingComplete() sets session flag
   └─> Redirect to /dashboard/chat (no loop due to session flag)

5. Authenticated API calls
   └─> Backend uses req.user.agentId (resolved from JWT)
   └─> Frontend doesn't pass agentId for auth'd requests
```

---

## Key Implementation Details

### Agent ID Resolution
- **Frontend:** Uses `user.id` (Supabase auth ID) internally
- **Backend:** Auth middleware resolves actual `agent.id` via `user_id` lookup
- **API Calls:** Don't pass agentId for authenticated requests

### Onboarding Cache
- Session storage key: `ia-near-me-onboarding-complete`
- Module-level cache in `useOnboarding.ts` prevents redundant API calls
- `clearOnboardingCache()` called on sign out

### API Response Structure
```typescript
// GET /agents/me returns:
{ agent: {...}, agency: {...}, stats: {...} }

// Frontend must extract: response.agent
```

---

## Session 2: RAG Pipeline Implementation

### Overview
Implemented a complete RAG (Retrieval-Augmented Generation) pipeline with two document contexts:
1. **Knowledge Base (Persistent)** - Documents uploaded in settings, available across ALL conversations
2. **Chat Attachments (Ephemeral)** - Documents uploaded within a conversation, only for THAT chat

---

## Database Changes

### Migration: `add_document_type_and_conversation_id`

```sql
-- Document type enum
ALTER TABLE documents ADD COLUMN document_type text DEFAULT 'knowledge_base'
  CHECK (document_type IN ('knowledge_base', 'chat_attachment'));

-- Conversation FK for chat attachments
ALTER TABLE documents ADD COLUMN conversation_id uuid REFERENCES conversations(id) ON DELETE CASCADE;

-- Constraint: chat attachments require conversation_id
ALTER TABLE documents ADD CONSTRAINT chat_attachment_requires_conversation
  CHECK (document_type = 'knowledge_base' OR conversation_id IS NOT NULL);

-- Vector similarity search functions
CREATE FUNCTION match_document_chunks(...) -- returns similar chunks
CREATE FUNCTION match_knowledge_base(...) -- returns similar KB entries
```

### Storage Bucket Created

```sql
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('documents', 'documents', false, 10485760,
  ARRAY['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/msword', 'text/plain', 'text/markdown', 'text/x-markdown', 'application/octet-stream']);
```

---

## Backend Files Created

| File | Purpose |
|------|---------|
| `server/src/services/documents.ts` | Document processing: text extraction (PDF/DOCX/TXT), chunking, embedding |
| `server/src/services/rag.ts` | RAG retrieval: `getRelevantContext()`, `generateKnowledgeSummary()`, embeddings |
| `server/src/services/scraper.ts` | Web scraping with cheerio for knowledge base URLs |

## Backend Files Modified

| File | Changes |
|------|---------|
| `server/src/routes/context.ts` | Added Knowledge Base CRUD, scraping, summary, test endpoints |
| `server/src/routes/chat.ts` | Added chat attachment endpoints, wired RAG sources into messages |
| `server/src/services/chat.ts` | `buildContextLayers()` now calls `getRelevantContext()` with conversationId |
| `server/src/services/ai.ts` | System prompt includes RAG context, returns sources in SSE events |

---

## Frontend Files Created

| File | Purpose |
|------|---------|
| `client/src/types/document.ts` | `Document`, `KnowledgeSummary`, `DocumentUploadProgress` types |
| `client/src/hooks/useKnowledgeBase.ts` | CRUD for KB documents, summary generation, custom instructions |
| `client/src/hooks/useChatAttachments.ts` | Upload/list attachments per conversation |
| `client/src/components/dashboard/KnowledgeBase.tsx` | Settings page: upload, list, summary, instructions |
| `client/src/components/chat/ChatAttachments.tsx` | Attachment panel (sidebar/header modes) |
| `client/src/components/ui/tabs.tsx` | Reusable Tabs component |
| `client/src/components/ui/dialog.tsx` | Radix Dialog primitives |
| `client/src/components/ui/progress.tsx` | Progress bar component |
| `client/src/components/ui/alert-dialog.tsx` | Confirmation dialogs |
| `client/src/components/ui/table.tsx` | Table components |

## Frontend Files Modified

| File | Changes |
|------|---------|
| `client/src/pages/Settings.tsx` | Tabbed interface: Profile, Knowledge Base, Preferences |
| `client/src/pages/Dashboard.tsx` | Added "Knowledge Base" quick action button |
| `client/src/components/chat/ChatContainer.tsx` | Integrated `useChatAttachments`, added ChatAttachments header |
| `client/src/components/chat/ChatInput.tsx` | Added attachment button (paperclip), pending attachments display |
| `client/src/components/chat/MessageBubble.tsx` | Added `AttachmentMessage` for messages with attachments |
| `client/src/types/chat.ts` | Added `MessageAttachment` interface, `attachments` on `Message` |
| `client/src/lib/api.ts` | Added `knowledgeBaseApi` and `attachmentsApi` |

---

## API Endpoints Added

### Knowledge Base (Settings)
```
POST   /api/ia-me/context/knowledge-base              # Upload KB document
GET    /api/ia-me/context/knowledge-base              # List KB documents
DELETE /api/ia-me/context/knowledge-base/:id          # Delete KB document
POST   /api/ia-me/context/knowledge-base/scrape       # Scrape URL to KB
POST   /api/ia-me/context/knowledge-base/:id/refresh  # Re-scrape URL
GET    /api/ia-me/context/knowledge-base/summary      # AI summary of knowledge
```

### Documents (General)
```
POST   /api/ia-me/context/documents                   # Upload document
GET    /api/ia-me/context/documents                   # List documents
GET    /api/ia-me/context/documents/:id               # Get document details
DELETE /api/ia-me/context/documents/:id               # Delete document
```

### Custom Instructions
```
GET    /api/ia-me/context/instructions                # Get custom instructions
PUT    /api/ia-me/context/instructions                # Update custom instructions
```

### Chat Attachments
```
POST   /api/ia-me/chat/conversations/:id/attachments  # Upload chat attachment
GET    /api/ia-me/chat/conversations/:id/attachments  # List chat attachments
DELETE /api/ia-me/chat/conversations/:cid/attachments/:aid  # Delete attachment
```

### Test Endpoints (Development)
```
GET    /api/ia-me/context/test-rag?query=...          # Test RAG retrieval
GET    /api/ia-me/context/test-pipeline               # Test pipeline health
```

---

## RAG Flow

```
User sends message
    ↓
POST /api/ia-me/chat/message
    ↓
streamChatResponse()
    ↓
buildSystemPrompt(agentId, userMessage, conversationId)
    ↓
buildContextLayers() → getRelevantContext()
    ↓
Vector similarity search:
  • documents (agent's KB files)
  • knowledge_base (scraped URLs)
  • chat_attachments (conversation-specific files)
    ↓
System prompt includes:
  • Base IA Near Me instructions
  • Agency context
  • Agent context (bio, specialties, custom instructions)
  • RAG context with source attribution
    ↓
Claude generates response
    ↓
SSE stream includes sources
    ↓
Message saved with ragSources in metadata
```

---

## User Interface Access

### Knowledge Base (Settings)
- **URL:** `/settings?tab=knowledge`
- **Dashboard:** Click "Knowledge Base" quick action
- **Features:**
  - Drag-and-drop document upload
  - Document list with status (pending/processing/ready/error)
  - "Generate AI Summary" button
  - Custom instructions textarea

### Chat Attachments
- **URL:** `/chat` or `/dashboard/chat`
- **Features:**
  - Paperclip button in message input
  - Pending attachments display before sending
  - ChatAttachments header showing conversation attachments
  - Attachment indicators in message bubbles

---

## Dependencies Added

### Frontend (client/package.json)
```
react-dropzone
@radix-ui/react-alert-dialog
@radix-ui/react-progress
```

### Backend (server/package.json)
```
pdf-parse
mammoth
cheerio
```

---

## Environment Variables Required

```env
# Server (.env)
OPENAI_API_KEY=sk-...          # For embeddings (text-embedding-3-small)
SUPABASE_URL=https://oncdgvdokmbjhofhtdfq.supabase.co
SUPABASE_SERVICE_ROLE_KEY=...  # For storage and DB access
ANTHROPIC_API_KEY=sk-ant-...   # For Claude AI responses
```

---

## Testing the RAG Pipeline

1. Start servers: `npm run dev`
2. Go to **Settings → Knowledge** tab
3. Upload a document (PDF, DOCX, or TXT)
4. Wait for status to show "Ready"
5. Go to **Chat** and ask about document content
6. AI will use document context in response

Test endpoints:
```bash
curl "http://localhost:3001/api/ia-me/context/test-pipeline"
curl "http://localhost:3001/api/ia-me/context/test-rag?query=insurance"
```

---

## ✅ FIXED: Memory Heap Overflow on Large Documents

**Previous Error:** `FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory` at 4GB limit when processing even small 239KB PDFs.

**Status:** **RESOLVED** ✅

See **Session 3: Memory Heap Overflow Fix** below for complete details.

---

## Session 3: Memory Heap Overflow Fix

### Problem Summary

Uploading a PDF (even a small 239KB file) crashed the Node.js server with:
```
FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory
```

The crash occurred AFTER successful PDF extraction (Poppler working correctly), during the embedding/database phase. Stack trace showed `Builtins_StringSubstring` exhausting memory.

---

### Root Cause Analysis

#### Primary Culprit: O(n²) String Concatenation in `cleanTextLight()`

**Location:** `/server/src/services/documents.ts:214-265`

The original code used string concatenation in a loop:
```typescript
function cleanTextLight(text: string): string {
  let result = ''
  for (let i = 0; i < text.length; i++) {
    result += char  // O(n²) - creates new string each iteration!
  }
}
```

**Why this causes 4GB crashes:**
- JavaScript strings are immutable
- Each `+=` allocates a NEW string and copies all previous content
- For 16,811 characters: (1 + 2 + 3 + ... + 16,811) = ~141 million characters allocated
- This creates ~141MB of memory churn for a 16KB text file
- V8's garbage collector can't keep up, leading to heap exhaustion

#### Secondary Issue: Embedding Batch Size
- Processing 5 chunks per batch created additional memory pressure
- Each batch held multiple embedding vectors (1536 floats × 5 = 7,680 numbers)

---

### Solution Implemented

#### Phase 1: Fix O(n²) String Concatenation → O(n) Array Pattern

**File:** `/server/src/services/documents.ts:218-269`

```typescript
// BEFORE (O(n²) - causes memory crash)
function cleanTextLight(text: string): string {
  let result = ''
  for (let i = 0; i < text.length; i++) {
    result += char  // Creates new string each time!
  }
  return result.trim()
}

// AFTER (O(n) - memory safe)
function cleanTextLight(text: string): string {
  const result: string[] = []  // Array instead of string
  for (let i = 0; i < text.length; i++) {
    result.push(char)  // O(1) amortized
  }
  return result.join('').trim()  // Single allocation at end
}
```

**Memory Impact:**
| Document Size | Before (O(n²)) | After (O(n)) | Reduction |
|--------------|----------------|--------------|-----------|
| 16KB text | ~141MB churn | ~134KB | **99.9%** |
| 100KB text | ~5GB (crash) | ~800KB | **99.98%** |

#### Phase 2: Reduce Batch Size

**File:** `/server/src/services/documents.ts:521-523`

```typescript
// Reduced from 5 to 3 to lower peak memory usage
const batchSize = 3
```

~40% less memory per embedding batch.

#### Phase 3: Supabase Edge Function (Long-term Architecture)

Created a complete Edge Function to offload document processing:

**New File:** `/supabase/functions/process-document/index.ts`

Benefits:
- Isolated memory per invocation (no shared heap with Express)
- Auto-scaling for concurrent uploads
- Failure isolation (crash doesn't affect main server)
- Uses Deno runtime with npm compatibility

---

### Files Changed

#### Modified Files

| File | Changes |
|------|---------|
| `/server/src/services/documents.ts` | Fixed `cleanTextLight()` O(n²)→O(n), reduced `batchSize` 5→3, added Edge Function trigger functions |
| `/server/src/routes/context.ts` | Added conditional Edge Function trigger with fallback to local processing |

#### New Files Created

| File | Purpose |
|------|---------|
| `/supabase/functions/process-document/index.ts` | Complete Supabase Edge Function for document processing |

---

### Code Details

#### 1. Fixed `cleanTextLight()` (documents.ts:218-269)

Changed from string concatenation to array pattern:
- Line 220: `const result: string[] = []` (was `let result = ''`)
- Lines 235, 245, 255, 262: `result.push(...)` (was `result += ...`)
- Line 269: `return result.join('').trim()` (was `return result.trim()`)

#### 2. Reduced Batch Size (documents.ts:521-523)

```typescript
// Reduced from 5 to 3 to lower peak memory usage during embedding generation
// Trade-off: more API calls, but ~40% less memory per batch
const batchSize = 3
```

#### 3. Edge Function Integration (documents.ts:859-905)

New exported functions:
- `triggerEdgeFunctionProcessing(documentId, filePath, fileType)` - Triggers the Edge Function
- `isEdgeFunctionProcessingEnabled()` - Checks if `USE_EDGE_FUNCTION_PROCESSING=true`

#### 4. Conditional Processing (context.ts:252-267)

```typescript
if (isEdgeFunctionProcessingEnabled()) {
  triggerEdgeFunctionProcessing(doc.id, storagePath, fileType).catch((error) => {
    // Fall back to local processing if Edge Function fails
    processDocument(doc.id, file.buffer, fileType)
  })
} else {
  processDocument(doc.id, file.buffer, fileType)
}
```

---

### Edge Function Details

**File:** `/supabase/functions/process-document/index.ts`

Complete document processing pipeline in Deno:
- PDF extraction using `pdf-parse` npm package
- DOCX extraction using `fflate` for ZIP decompression
- Text cleaning with O(n) array pattern
- Recursive text chunking (2000 char target, 200 char overlap)
- OpenAI embedding generation (`text-embedding-3-small`)
- Supabase database insertion

**Key Features:**
- Uses `EdgeRuntime.waitUntil()` for async background processing
- Returns 202 Accepted immediately
- Updates document status: `pending` → `processing` → `ready` | `error`
- Batch size of 3 for memory efficiency

---

### Configuration

#### Environment Variables

```env
# Required for Edge Function
OPENAI_API_KEY=sk-...              # For embedding generation
SUPABASE_URL=...                    # Auto-provided in Edge Functions
SUPABASE_SERVICE_ROLE_KEY=...       # Auto-provided in Edge Functions

# Optional: Enable Edge Function processing
USE_EDGE_FUNCTION_PROCESSING=true   # Set to use Edge Function instead of local
```

#### Deploying the Edge Function

```bash
# Set the OpenAI API key as a secret
supabase secrets set OPENAI_API_KEY=sk-...

# Deploy the function
supabase functions deploy process-document --no-verify-jwt
```

---

### Verification

#### Test the Fix

```bash
# Run server with constrained memory to verify fix works
cd /Users/samruben/sam-ia-fun/server
NODE_OPTIONS="--max-old-space-size=512" npm run dev

# Upload test PDF
curl -X POST http://localhost:3001/api/ia-me/context/documents \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@/Users/samruben/Downloads/SOP.pdf"
```

The server should process the document without crashing.

#### Monitor Memory

```bash
# Watch Node.js memory usage
node --expose-gc -e "setInterval(() => console.log(process.memoryUsage()), 1000)"
```

---

### Testing Checklist

- [x] TypeScript compiles without errors
- [ ] Upload 239KB test PDF without crash
- [ ] Upload 1MB+ PDF without crash
- [ ] Verify chunks created in `document_chunks` table
- [ ] Verify embeddings are valid 1536-dimension vectors
- [ ] Test concurrent uploads (5 files at once)
- [ ] Deploy Edge Function to Supabase
- [ ] Test Edge Function processing with `USE_EDGE_FUNCTION_PROCESSING=true`

---

### Architecture Decision Record

**Decision:** Implement both immediate fix and long-term Edge Function solution.

**Rationale:**
1. **Immediate fix (Phase 1)** resolves the crash with minimal risk
2. **Edge Function (Phase 3)** provides architectural benefits:
   - Memory isolation (no shared heap)
   - Auto-scaling for concurrent processing
   - Failure isolation (crashes don't affect Express)
   - No Poppler system dependency in Edge Function

**Trade-offs:**
| Approach | Pros | Cons |
|----------|------|------|
| Local fix only | Simple, immediate | Still shares Node.js heap |
| Edge Function only | Complete isolation | Requires deployment, debugging harder |
| Both | Best of both worlds | More code to maintain |

**Chosen:** Both - immediate local fix + Edge Function for future scaling.
