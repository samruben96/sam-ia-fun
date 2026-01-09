-- Row Level Security Policies for IA Near Me

-- Enable RLS on all tables
ALTER TABLE agencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_base ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_logs ENABLE ROW LEVEL SECURITY;

-- Helper function to get current user's agent
CREATE OR REPLACE FUNCTION get_current_agent_id()
RETURNS UUID AS $$
BEGIN
    RETURN (
        SELECT id FROM agents
        WHERE user_id = auth.uid()
        LIMIT 1
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Helper function to get current user's agency
CREATE OR REPLACE FUNCTION get_current_agency_id()
RETURNS UUID AS $$
BEGIN
    RETURN (
        SELECT agency_id FROM agents
        WHERE user_id = auth.uid()
        LIMIT 1
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Agencies policies
CREATE POLICY "Users can view their own agency"
    ON agencies FOR SELECT
    USING (id = get_current_agency_id());

CREATE POLICY "Users can update their own agency"
    ON agencies FOR UPDATE
    USING (id = get_current_agency_id());

-- Agents policies
CREATE POLICY "Users can view their own agent profile"
    ON agents FOR SELECT
    USING (user_id = auth.uid());

CREATE POLICY "Users can update their own agent profile"
    ON agents FOR UPDATE
    USING (user_id = auth.uid());

CREATE POLICY "Users can view agents in their agency"
    ON agents FOR SELECT
    USING (agency_id = get_current_agency_id());

-- Conversations policies
CREATE POLICY "Agents can view their own conversations"
    ON conversations FOR SELECT
    USING (agent_id = get_current_agent_id());

CREATE POLICY "Agents can create conversations"
    ON conversations FOR INSERT
    WITH CHECK (agent_id = get_current_agent_id());

CREATE POLICY "Agents can update their own conversations"
    ON conversations FOR UPDATE
    USING (agent_id = get_current_agent_id());

CREATE POLICY "Agents can delete their own conversations"
    ON conversations FOR DELETE
    USING (agent_id = get_current_agent_id());

-- Messages policies
CREATE POLICY "Users can view messages in their conversations"
    ON messages FOR SELECT
    USING (
        conversation_id IN (
            SELECT id FROM conversations
            WHERE agent_id = get_current_agent_id()
        )
    );

CREATE POLICY "Users can create messages in their conversations"
    ON messages FOR INSERT
    WITH CHECK (
        conversation_id IN (
            SELECT id FROM conversations
            WHERE agent_id = get_current_agent_id()
        )
    );

-- Documents policies
CREATE POLICY "Agents can view their own documents"
    ON documents FOR SELECT
    USING (agent_id = get_current_agent_id() OR agency_id = get_current_agency_id());

CREATE POLICY "Agents can create documents"
    ON documents FOR INSERT
    WITH CHECK (agent_id = get_current_agent_id());

CREATE POLICY "Agents can update their own documents"
    ON documents FOR UPDATE
    USING (agent_id = get_current_agent_id());

CREATE POLICY "Agents can delete their own documents"
    ON documents FOR DELETE
    USING (agent_id = get_current_agent_id());

-- Document chunks policies (inherit from documents)
CREATE POLICY "Users can view chunks of their documents"
    ON document_chunks FOR SELECT
    USING (
        document_id IN (
            SELECT id FROM documents
            WHERE agent_id = get_current_agent_id()
            OR agency_id = get_current_agency_id()
        )
    );

-- Knowledge base policies
CREATE POLICY "Agents can view their knowledge base"
    ON knowledge_base FOR SELECT
    USING (agent_id = get_current_agent_id() OR agency_id = get_current_agency_id());

CREATE POLICY "Agents can manage their knowledge base"
    ON knowledge_base FOR ALL
    USING (agent_id = get_current_agent_id());

-- Call logs policies
CREATE POLICY "Agents can view their call logs"
    ON call_logs FOR SELECT
    USING (agent_id = get_current_agent_id());

CREATE POLICY "Agents can create call logs"
    ON call_logs FOR INSERT
    WITH CHECK (agent_id = get_current_agent_id());

-- Service role bypass (for backend operations)
-- These policies allow the service role to perform any operation
CREATE POLICY "Service role has full access to agencies"
    ON agencies FOR ALL
    USING (auth.jwt() ->> 'role' = 'service_role');

CREATE POLICY "Service role has full access to agents"
    ON agents FOR ALL
    USING (auth.jwt() ->> 'role' = 'service_role');

CREATE POLICY "Service role has full access to conversations"
    ON conversations FOR ALL
    USING (auth.jwt() ->> 'role' = 'service_role');

CREATE POLICY "Service role has full access to messages"
    ON messages FOR ALL
    USING (auth.jwt() ->> 'role' = 'service_role');

CREATE POLICY "Service role has full access to documents"
    ON documents FOR ALL
    USING (auth.jwt() ->> 'role' = 'service_role');

CREATE POLICY "Service role has full access to document_chunks"
    ON document_chunks FOR ALL
    USING (auth.jwt() ->> 'role' = 'service_role');

CREATE POLICY "Service role has full access to knowledge_base"
    ON knowledge_base FOR ALL
    USING (auth.jwt() ->> 'role' = 'service_role');

CREATE POLICY "Service role has full access to call_logs"
    ON call_logs FOR ALL
    USING (auth.jwt() ->> 'role' = 'service_role');
