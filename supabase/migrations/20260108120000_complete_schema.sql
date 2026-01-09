-- =====================================================
-- IA Near Me - Complete Database Schema Migration
-- Project ID: oncdgvdokmbjhofhtdfq
-- Created: 2026-01-08
-- =====================================================

-- Enable required extensions (pgvector should already be enabled)
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;

-- =====================================================
-- TRIGGER FUNCTION: Auto-update updated_at timestamp
-- =====================================================
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- =====================================================
-- TABLE: agencies - Organizations
-- =====================================================
-- Add missing columns if they don't exist
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public'
                   AND table_name = 'agencies'
                   AND column_name = 'subscription_tier') THEN
        ALTER TABLE public.agencies ADD COLUMN subscription_tier TEXT DEFAULT 'free';
    END IF;
END $$;

-- Create updated_at trigger for agencies
DROP TRIGGER IF EXISTS update_agencies_updated_at ON public.agencies;
CREATE TRIGGER update_agencies_updated_at
    BEFORE UPDATE ON public.agencies
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- =====================================================
-- TABLE: agents - Individual insurance agents
-- =====================================================
-- Create updated_at trigger for agents
DROP TRIGGER IF EXISTS update_agents_updated_at ON public.agents;
CREATE TRIGGER update_agents_updated_at
    BEFORE UPDATE ON public.agents
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- =====================================================
-- TABLE: conversations - Chat sessions
-- =====================================================
-- Add missing columns
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public'
                   AND table_name = 'conversations'
                   AND column_name = 'is_archived') THEN
        ALTER TABLE public.conversations ADD COLUMN is_archived BOOLEAN DEFAULT FALSE;
    END IF;
END $$;

-- Create updated_at trigger for conversations
DROP TRIGGER IF EXISTS update_conversations_updated_at ON public.conversations;
CREATE TRIGGER update_conversations_updated_at
    BEFORE UPDATE ON public.conversations
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- Create index for archived conversations queries
CREATE INDEX IF NOT EXISTS idx_conversations_is_archived ON public.conversations(is_archived);
CREATE INDEX IF NOT EXISTS idx_conversations_agent_id ON public.conversations(agent_id);
CREATE INDEX IF NOT EXISTS idx_conversations_type ON public.conversations(type);
CREATE INDEX IF NOT EXISTS idx_conversations_created_at ON public.conversations(created_at DESC);

-- =====================================================
-- TABLE: messages - Individual messages
-- =====================================================
-- Create indexes for messages
CREATE INDEX IF NOT EXISTS idx_messages_conversation_id ON public.messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON public.messages(created_at);
CREATE INDEX IF NOT EXISTS idx_messages_role ON public.messages(role);

-- =====================================================
-- TABLE: documents - Uploaded files for RAG
-- =====================================================
-- Create updated_at trigger for documents
DROP TRIGGER IF EXISTS update_documents_updated_at ON public.documents;
CREATE TRIGGER update_documents_updated_at
    BEFORE UPDATE ON public.documents
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- Create indexes for documents
CREATE INDEX IF NOT EXISTS idx_documents_agent_id ON public.documents(agent_id);
CREATE INDEX IF NOT EXISTS idx_documents_agency_id ON public.documents(agency_id);
CREATE INDEX IF NOT EXISTS idx_documents_status ON public.documents(status);

-- =====================================================
-- TABLE: document_chunks - Chunked document content with embeddings
-- =====================================================
-- Create indexes for document_chunks
CREATE INDEX IF NOT EXISTS idx_document_chunks_document_id ON public.document_chunks(document_id);
CREATE INDEX IF NOT EXISTS idx_document_chunks_chunk_index ON public.document_chunks(chunk_index);

-- Create HNSW index for vector similarity search on document_chunks
CREATE INDEX IF NOT EXISTS idx_document_chunks_embedding
ON public.document_chunks
USING hnsw (embedding vector_cosine_ops);

-- =====================================================
-- TABLE: knowledge_base - Scraped web content
-- =====================================================
-- Create updated_at trigger for knowledge_base
DROP TRIGGER IF EXISTS update_knowledge_base_updated_at ON public.knowledge_base;
CREATE TRIGGER update_knowledge_base_updated_at
    BEFORE UPDATE ON public.knowledge_base
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- Create indexes for knowledge_base
CREATE INDEX IF NOT EXISTS idx_knowledge_base_agent_id ON public.knowledge_base(agent_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_base_agency_id ON public.knowledge_base(agency_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_base_source_url ON public.knowledge_base(source_url);

-- Create HNSW index for vector similarity search on knowledge_base
CREATE INDEX IF NOT EXISTS idx_knowledge_base_embedding
ON public.knowledge_base
USING hnsw (embedding vector_cosine_ops);

-- =====================================================
-- TABLE: chat_contexts - Agent/Agency personalization
-- =====================================================
CREATE TABLE IF NOT EXISTS public.chat_contexts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    agent_id UUID REFERENCES public.agents(id) ON DELETE CASCADE,
    agency_id UUID REFERENCES public.agencies(id) ON DELETE CASCADE,
    context_type TEXT NOT NULL CHECK (context_type IN ('custom_instructions', 'personality', 'knowledge')),
    content TEXT NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    CONSTRAINT chat_contexts_owner_check CHECK (
        (agent_id IS NOT NULL AND agency_id IS NULL) OR
        (agent_id IS NULL AND agency_id IS NOT NULL)
    )
);

-- Create indexes for chat_contexts
CREATE INDEX IF NOT EXISTS idx_chat_contexts_agent_id ON public.chat_contexts(agent_id);
CREATE INDEX IF NOT EXISTS idx_chat_contexts_agency_id ON public.chat_contexts(agency_id);
CREATE INDEX IF NOT EXISTS idx_chat_contexts_type ON public.chat_contexts(context_type);
CREATE INDEX IF NOT EXISTS idx_chat_contexts_is_active ON public.chat_contexts(is_active);

-- Create updated_at trigger for chat_contexts
DROP TRIGGER IF EXISTS update_chat_contexts_updated_at ON public.chat_contexts;
CREATE TRIGGER update_chat_contexts_updated_at
    BEFORE UPDATE ON public.chat_contexts
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- Enable RLS on chat_contexts
ALTER TABLE public.chat_contexts ENABLE ROW LEVEL SECURITY;

-- =====================================================
-- TABLE: call_logs - Voice call records
-- =====================================================
-- Add missing columns to call_logs
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public'
                   AND table_name = 'call_logs'
                   AND column_name = 'livekit_room_id') THEN
        ALTER TABLE public.call_logs ADD COLUMN livekit_room_id TEXT;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public'
                   AND table_name = 'call_logs'
                   AND column_name = 'caller_phone') THEN
        ALTER TABLE public.call_logs ADD COLUMN caller_phone TEXT;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public'
                   AND table_name = 'call_logs'
                   AND column_name = 'status') THEN
        ALTER TABLE public.call_logs ADD COLUMN status TEXT DEFAULT 'in_progress'
            CHECK (status IN ('in_progress', 'completed', 'failed'));
    END IF;
END $$;

-- Create indexes for call_logs
CREATE INDEX IF NOT EXISTS idx_call_logs_agent_id ON public.call_logs(agent_id);
CREATE INDEX IF NOT EXISTS idx_call_logs_conversation_id ON public.call_logs(conversation_id);
CREATE INDEX IF NOT EXISTS idx_call_logs_room_name ON public.call_logs(room_name);
CREATE INDEX IF NOT EXISTS idx_call_logs_started_at ON public.call_logs(started_at DESC);

-- =====================================================
-- FUNCTION: match_documents - Vector similarity search
-- =====================================================
CREATE OR REPLACE FUNCTION public.match_documents(
    query_embedding VECTOR(1536),
    match_count INT DEFAULT 5,
    filter JSONB DEFAULT '{}'::JSONB
)
RETURNS TABLE (
    id UUID,
    document_id UUID,
    content TEXT,
    chunk_index INT,
    metadata JSONB,
    similarity FLOAT
)
LANGUAGE plpgsql
AS $$
DECLARE
    filter_agent_id UUID;
    filter_agency_id UUID;
BEGIN
    -- Extract filter values
    filter_agent_id := (filter->>'agent_id')::UUID;
    filter_agency_id := (filter->>'agency_id')::UUID;

    RETURN QUERY
    SELECT
        dc.id,
        dc.document_id,
        dc.content,
        dc.chunk_index,
        dc.metadata,
        1 - (dc.embedding <=> query_embedding) AS similarity
    FROM public.document_chunks dc
    JOIN public.documents d ON dc.document_id = d.id
    WHERE
        dc.embedding IS NOT NULL
        AND d.status = 'ready'
        AND (filter_agent_id IS NULL OR d.agent_id = filter_agent_id)
        AND (filter_agency_id IS NULL OR d.agency_id = filter_agency_id)
    ORDER BY dc.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;

-- =====================================================
-- FUNCTION: match_knowledge - Knowledge base similarity search
-- =====================================================
CREATE OR REPLACE FUNCTION public.match_knowledge(
    query_embedding VECTOR(1536),
    match_count INT DEFAULT 5,
    filter JSONB DEFAULT '{}'::JSONB
)
RETURNS TABLE (
    id UUID,
    source_url TEXT,
    title TEXT,
    content TEXT,
    metadata JSONB,
    similarity FLOAT
)
LANGUAGE plpgsql
AS $$
DECLARE
    filter_agent_id UUID;
    filter_agency_id UUID;
BEGIN
    -- Extract filter values
    filter_agent_id := (filter->>'agent_id')::UUID;
    filter_agency_id := (filter->>'agency_id')::UUID;

    RETURN QUERY
    SELECT
        kb.id,
        kb.source_url,
        kb.title,
        kb.content,
        kb.metadata,
        1 - (kb.embedding <=> query_embedding) AS similarity
    FROM public.knowledge_base kb
    WHERE
        kb.embedding IS NOT NULL
        AND (filter_agent_id IS NULL OR kb.agent_id = filter_agent_id)
        AND (filter_agency_id IS NULL OR kb.agency_id = filter_agency_id)
    ORDER BY kb.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;

-- =====================================================
-- FUNCTION: combined_rag_search - Search both documents and knowledge base
-- =====================================================
CREATE OR REPLACE FUNCTION public.combined_rag_search(
    query_embedding VECTOR(1536),
    match_count INT DEFAULT 10,
    filter JSONB DEFAULT '{}'::JSONB
)
RETURNS TABLE (
    id UUID,
    source_type TEXT,
    source_id UUID,
    content TEXT,
    title TEXT,
    metadata JSONB,
    similarity FLOAT
)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    (
        SELECT
            dc.id,
            'document'::TEXT AS source_type,
            dc.document_id AS source_id,
            dc.content,
            d.name AS title,
            dc.metadata,
            1 - (dc.embedding <=> query_embedding) AS similarity
        FROM public.document_chunks dc
        JOIN public.documents d ON dc.document_id = d.id
        WHERE
            dc.embedding IS NOT NULL
            AND d.status = 'ready'
            AND ((filter->>'agent_id')::UUID IS NULL OR d.agent_id = (filter->>'agent_id')::UUID)
            AND ((filter->>'agency_id')::UUID IS NULL OR d.agency_id = (filter->>'agency_id')::UUID)
    )
    UNION ALL
    (
        SELECT
            kb.id,
            'knowledge'::TEXT AS source_type,
            kb.id AS source_id,
            kb.content,
            kb.title,
            kb.metadata,
            1 - (kb.embedding <=> query_embedding) AS similarity
        FROM public.knowledge_base kb
        WHERE
            kb.embedding IS NOT NULL
            AND ((filter->>'agent_id')::UUID IS NULL OR kb.agent_id = (filter->>'agent_id')::UUID)
            AND ((filter->>'agency_id')::UUID IS NULL OR kb.agency_id = (filter->>'agency_id')::UUID)
    )
    ORDER BY similarity DESC
    LIMIT match_count;
END;
$$;

-- =====================================================
-- RLS POLICIES
-- =====================================================

-- agencies policies
DROP POLICY IF EXISTS "Users can view their own agency" ON public.agencies;
CREATE POLICY "Users can view their own agency" ON public.agencies
    FOR SELECT USING (
        id IN (
            SELECT agency_id FROM public.agents WHERE user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "Users can update their own agency" ON public.agencies;
CREATE POLICY "Users can update their own agency" ON public.agencies
    FOR UPDATE USING (
        id IN (
            SELECT agency_id FROM public.agents WHERE user_id = auth.uid()
        )
    );

-- agents policies
DROP POLICY IF EXISTS "Users can view agents in their agency" ON public.agents;
CREATE POLICY "Users can view agents in their agency" ON public.agents
    FOR SELECT USING (
        user_id = auth.uid() OR
        agency_id IN (
            SELECT agency_id FROM public.agents WHERE user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "Users can update their own agent record" ON public.agents;
CREATE POLICY "Users can update their own agent record" ON public.agents
    FOR UPDATE USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can insert their own agent record" ON public.agents;
CREATE POLICY "Users can insert their own agent record" ON public.agents
    FOR INSERT WITH CHECK (user_id = auth.uid());

-- conversations policies
DROP POLICY IF EXISTS "Users can view their conversations" ON public.conversations;
CREATE POLICY "Users can view their conversations" ON public.conversations
    FOR SELECT USING (
        agent_id IN (
            SELECT id FROM public.agents WHERE user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "Users can create conversations" ON public.conversations;
CREATE POLICY "Users can create conversations" ON public.conversations
    FOR INSERT WITH CHECK (
        agent_id IN (
            SELECT id FROM public.agents WHERE user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "Users can update their conversations" ON public.conversations;
CREATE POLICY "Users can update their conversations" ON public.conversations
    FOR UPDATE USING (
        agent_id IN (
            SELECT id FROM public.agents WHERE user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "Users can delete their conversations" ON public.conversations;
CREATE POLICY "Users can delete their conversations" ON public.conversations
    FOR DELETE USING (
        agent_id IN (
            SELECT id FROM public.agents WHERE user_id = auth.uid()
        )
    );

-- messages policies
DROP POLICY IF EXISTS "Users can view messages in their conversations" ON public.messages;
CREATE POLICY "Users can view messages in their conversations" ON public.messages
    FOR SELECT USING (
        conversation_id IN (
            SELECT c.id FROM public.conversations c
            JOIN public.agents a ON c.agent_id = a.id
            WHERE a.user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "Users can create messages in their conversations" ON public.messages;
CREATE POLICY "Users can create messages in their conversations" ON public.messages
    FOR INSERT WITH CHECK (
        conversation_id IN (
            SELECT c.id FROM public.conversations c
            JOIN public.agents a ON c.agent_id = a.id
            WHERE a.user_id = auth.uid()
        )
    );

-- documents policies
DROP POLICY IF EXISTS "Users can view their documents" ON public.documents;
CREATE POLICY "Users can view their documents" ON public.documents
    FOR SELECT USING (
        agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid()) OR
        agency_id IN (SELECT agency_id FROM public.agents WHERE user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can create documents" ON public.documents;
CREATE POLICY "Users can create documents" ON public.documents
    FOR INSERT WITH CHECK (
        agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid()) OR
        agency_id IN (SELECT agency_id FROM public.agents WHERE user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can update their documents" ON public.documents;
CREATE POLICY "Users can update their documents" ON public.documents
    FOR UPDATE USING (
        agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid()) OR
        agency_id IN (SELECT agency_id FROM public.agents WHERE user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can delete their documents" ON public.documents;
CREATE POLICY "Users can delete their documents" ON public.documents
    FOR DELETE USING (
        agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid()) OR
        agency_id IN (SELECT agency_id FROM public.agents WHERE user_id = auth.uid())
    );

-- document_chunks policies
DROP POLICY IF EXISTS "Users can view chunks of their documents" ON public.document_chunks;
CREATE POLICY "Users can view chunks of their documents" ON public.document_chunks
    FOR SELECT USING (
        document_id IN (
            SELECT d.id FROM public.documents d
            WHERE d.agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid())
            OR d.agency_id IN (SELECT agency_id FROM public.agents WHERE user_id = auth.uid())
        )
    );

DROP POLICY IF EXISTS "Users can create chunks for their documents" ON public.document_chunks;
CREATE POLICY "Users can create chunks for their documents" ON public.document_chunks
    FOR INSERT WITH CHECK (
        document_id IN (
            SELECT d.id FROM public.documents d
            WHERE d.agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid())
            OR d.agency_id IN (SELECT agency_id FROM public.agents WHERE user_id = auth.uid())
        )
    );

DROP POLICY IF EXISTS "Users can delete chunks of their documents" ON public.document_chunks;
CREATE POLICY "Users can delete chunks of their documents" ON public.document_chunks
    FOR DELETE USING (
        document_id IN (
            SELECT d.id FROM public.documents d
            WHERE d.agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid())
            OR d.agency_id IN (SELECT agency_id FROM public.agents WHERE user_id = auth.uid())
        )
    );

-- knowledge_base policies
DROP POLICY IF EXISTS "Users can view their knowledge base" ON public.knowledge_base;
CREATE POLICY "Users can view their knowledge base" ON public.knowledge_base
    FOR SELECT USING (
        agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid()) OR
        agency_id IN (SELECT agency_id FROM public.agents WHERE user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can create knowledge base entries" ON public.knowledge_base;
CREATE POLICY "Users can create knowledge base entries" ON public.knowledge_base
    FOR INSERT WITH CHECK (
        agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid()) OR
        agency_id IN (SELECT agency_id FROM public.agents WHERE user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can update their knowledge base" ON public.knowledge_base;
CREATE POLICY "Users can update their knowledge base" ON public.knowledge_base
    FOR UPDATE USING (
        agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid()) OR
        agency_id IN (SELECT agency_id FROM public.agents WHERE user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can delete from their knowledge base" ON public.knowledge_base;
CREATE POLICY "Users can delete from their knowledge base" ON public.knowledge_base
    FOR DELETE USING (
        agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid()) OR
        agency_id IN (SELECT agency_id FROM public.agents WHERE user_id = auth.uid())
    );

-- chat_contexts policies
DROP POLICY IF EXISTS "Users can view their chat contexts" ON public.chat_contexts;
CREATE POLICY "Users can view their chat contexts" ON public.chat_contexts
    FOR SELECT USING (
        agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid()) OR
        agency_id IN (SELECT agency_id FROM public.agents WHERE user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can create chat contexts" ON public.chat_contexts;
CREATE POLICY "Users can create chat contexts" ON public.chat_contexts
    FOR INSERT WITH CHECK (
        agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid()) OR
        agency_id IN (SELECT agency_id FROM public.agents WHERE user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can update their chat contexts" ON public.chat_contexts;
CREATE POLICY "Users can update their chat contexts" ON public.chat_contexts
    FOR UPDATE USING (
        agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid()) OR
        agency_id IN (SELECT agency_id FROM public.agents WHERE user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can delete their chat contexts" ON public.chat_contexts;
CREATE POLICY "Users can delete their chat contexts" ON public.chat_contexts
    FOR DELETE USING (
        agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid()) OR
        agency_id IN (SELECT agency_id FROM public.agents WHERE user_id = auth.uid())
    );

-- call_logs policies
DROP POLICY IF EXISTS "Users can view their call logs" ON public.call_logs;
CREATE POLICY "Users can view their call logs" ON public.call_logs
    FOR SELECT USING (
        agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can create call logs" ON public.call_logs;
CREATE POLICY "Users can create call logs" ON public.call_logs
    FOR INSERT WITH CHECK (
        agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can update their call logs" ON public.call_logs;
CREATE POLICY "Users can update their call logs" ON public.call_logs
    FOR UPDATE USING (
        agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid())
    );

-- =====================================================
-- SERVICE ROLE BYPASS POLICIES
-- These allow the backend service to access all data
-- =====================================================

-- Service role can access all agencies
DROP POLICY IF EXISTS "Service role can access all agencies" ON public.agencies;
CREATE POLICY "Service role can access all agencies" ON public.agencies
    FOR ALL USING (auth.role() = 'service_role');

-- Service role can access all agents
DROP POLICY IF EXISTS "Service role can access all agents" ON public.agents;
CREATE POLICY "Service role can access all agents" ON public.agents
    FOR ALL USING (auth.role() = 'service_role');

-- Service role can access all conversations
DROP POLICY IF EXISTS "Service role can access all conversations" ON public.conversations;
CREATE POLICY "Service role can access all conversations" ON public.conversations
    FOR ALL USING (auth.role() = 'service_role');

-- Service role can access all messages
DROP POLICY IF EXISTS "Service role can access all messages" ON public.messages;
CREATE POLICY "Service role can access all messages" ON public.messages
    FOR ALL USING (auth.role() = 'service_role');

-- Service role can access all documents
DROP POLICY IF EXISTS "Service role can access all documents" ON public.documents;
CREATE POLICY "Service role can access all documents" ON public.documents
    FOR ALL USING (auth.role() = 'service_role');

-- Service role can access all document_chunks
DROP POLICY IF EXISTS "Service role can access all document_chunks" ON public.document_chunks;
CREATE POLICY "Service role can access all document_chunks" ON public.document_chunks
    FOR ALL USING (auth.role() = 'service_role');

-- Service role can access all knowledge_base
DROP POLICY IF EXISTS "Service role can access all knowledge_base" ON public.knowledge_base;
CREATE POLICY "Service role can access all knowledge_base" ON public.knowledge_base
    FOR ALL USING (auth.role() = 'service_role');

-- Service role can access all chat_contexts
DROP POLICY IF EXISTS "Service role can access all chat_contexts" ON public.chat_contexts;
CREATE POLICY "Service role can access all chat_contexts" ON public.chat_contexts
    FOR ALL USING (auth.role() = 'service_role');

-- Service role can access all call_logs
DROP POLICY IF EXISTS "Service role can access all call_logs" ON public.call_logs;
CREATE POLICY "Service role can access all call_logs" ON public.call_logs
    FOR ALL USING (auth.role() = 'service_role');

-- =====================================================
-- COMMENTS FOR DOCUMENTATION
-- =====================================================
COMMENT ON TABLE public.agencies IS 'Organizations/agencies that agents belong to';
COMMENT ON TABLE public.agents IS 'Individual insurance agents with their profiles and settings';
COMMENT ON TABLE public.conversations IS 'Chat sessions (text and voice) between users and AI';
COMMENT ON TABLE public.messages IS 'Individual messages within conversations';
COMMENT ON TABLE public.documents IS 'Uploaded files for RAG knowledge retrieval';
COMMENT ON TABLE public.document_chunks IS 'Chunked document content with vector embeddings';
COMMENT ON TABLE public.knowledge_base IS 'Scraped web content with vector embeddings';
COMMENT ON TABLE public.chat_contexts IS 'Custom instructions and personality settings for agents/agencies';
COMMENT ON TABLE public.call_logs IS 'Voice call records from LiveKit';

COMMENT ON FUNCTION public.match_documents IS 'Vector similarity search for document chunks';
COMMENT ON FUNCTION public.match_knowledge IS 'Vector similarity search for knowledge base entries';
COMMENT ON FUNCTION public.combined_rag_search IS 'Combined RAG search across documents and knowledge base';
COMMENT ON FUNCTION public.update_updated_at_column IS 'Trigger function to auto-update updated_at timestamp';
