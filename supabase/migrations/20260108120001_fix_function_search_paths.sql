-- =====================================================
-- Fix Function Search Paths for Security
-- This migration sets explicit search_path for all functions
-- to prevent search path injection vulnerabilities
-- =====================================================

-- Fix update_updated_at_column function
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql
SET search_path = public;

-- Fix match_documents function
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
SET search_path = public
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

-- Fix match_knowledge function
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
SET search_path = public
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

-- Fix combined_rag_search function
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
SET search_path = public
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
