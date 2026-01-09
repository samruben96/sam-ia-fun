-- Vector search functions for RAG

-- Function to match document chunks by embedding similarity
CREATE OR REPLACE FUNCTION match_document_chunks(
    query_embedding vector(1536),
    match_threshold float DEFAULT 0.7,
    match_count int DEFAULT 5,
    p_agent_id uuid DEFAULT NULL,
    p_agency_id uuid DEFAULT NULL
)
RETURNS TABLE (
    id uuid,
    document_id uuid,
    content text,
    chunk_index int,
    similarity float,
    document_name text
)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    SELECT
        dc.id,
        dc.document_id,
        dc.content,
        dc.chunk_index,
        1 - (dc.embedding <=> query_embedding) AS similarity,
        d.name AS document_name
    FROM document_chunks dc
    JOIN documents d ON dc.document_id = d.id
    WHERE
        d.status = 'ready'
        AND (p_agent_id IS NULL OR d.agent_id = p_agent_id OR d.agency_id = p_agency_id)
        AND 1 - (dc.embedding <=> query_embedding) > match_threshold
    ORDER BY dc.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;

-- Function to match knowledge base entries by embedding similarity
CREATE OR REPLACE FUNCTION match_knowledge_base(
    query_embedding vector(1536),
    match_threshold float DEFAULT 0.7,
    match_count int DEFAULT 5,
    p_agent_id uuid DEFAULT NULL,
    p_agency_id uuid DEFAULT NULL
)
RETURNS TABLE (
    id uuid,
    source_url text,
    title text,
    content text,
    similarity float
)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    SELECT
        kb.id,
        kb.source_url,
        kb.title,
        kb.content,
        1 - (kb.embedding <=> query_embedding) AS similarity
    FROM knowledge_base kb
    WHERE
        (p_agent_id IS NULL OR kb.agent_id = p_agent_id OR kb.agency_id = p_agency_id)
        AND kb.embedding IS NOT NULL
        AND 1 - (kb.embedding <=> query_embedding) > match_threshold
    ORDER BY kb.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;

-- Function to get conversation history for semantic search
CREATE OR REPLACE FUNCTION get_recent_messages(
    p_conversation_id uuid,
    p_limit int DEFAULT 10
)
RETURNS TABLE (
    id uuid,
    role text,
    content text,
    created_at timestamptz
)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    SELECT
        m.id,
        m.role,
        m.content,
        m.created_at
    FROM messages m
    WHERE m.conversation_id = p_conversation_id
    ORDER BY m.created_at DESC
    LIMIT p_limit;
END;
$$;

-- Grant execute permissions to authenticated users
GRANT EXECUTE ON FUNCTION match_document_chunks TO authenticated;
GRANT EXECUTE ON FUNCTION match_knowledge_base TO authenticated;
GRANT EXECUTE ON FUNCTION get_recent_messages TO authenticated;

-- Grant execute permissions to service role
GRANT EXECUTE ON FUNCTION match_document_chunks TO service_role;
GRANT EXECUTE ON FUNCTION match_knowledge_base TO service_role;
GRANT EXECUTE ON FUNCTION get_recent_messages TO service_role;
