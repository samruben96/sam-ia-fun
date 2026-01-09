/**
 * Supabase database types
 * Auto-generate with: npx supabase gen types typescript --project-id your-project-id > src/types/database.ts
 */

export interface Database {
  public: {
    Tables: {
      agencies: {
        Row: {
          id: string
          name: string
          slug: string
          logo_url: string | null
          primary_color: string
          custom_instructions: string | null
          website_url: string | null
          phone: string | null
          email: string | null
          settings: Record<string, unknown>
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          name: string
          slug: string
          logo_url?: string | null
          primary_color?: string
          custom_instructions?: string | null
          website_url?: string | null
          phone?: string | null
          email?: string | null
          settings?: Record<string, unknown>
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['agencies']['Insert']>
      }
      agents: {
        Row: {
          id: string
          agency_id: string | null
          user_id: string | null
          name: string
          email: string
          phone: string | null
          bio: string | null
          avatar_url: string | null
          custom_instructions: string | null
          specialties: string[] | null
          licenses: Record<string, unknown>[]
          is_active: boolean
          settings: Record<string, unknown>
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          agency_id?: string | null
          user_id?: string | null
          name: string
          email: string
          phone?: string | null
          bio?: string | null
          avatar_url?: string | null
          custom_instructions?: string | null
          specialties?: string[] | null
          licenses?: Record<string, unknown>[]
          is_active?: boolean
          settings?: Record<string, unknown>
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['agents']['Insert']>
      }
      conversations: {
        Row: {
          id: string
          agent_id: string | null
          visitor_id: string | null
          type: 'client' | 'agent' | 'agency'
          channel: 'text' | 'voice'
          title: string | null
          metadata: Record<string, unknown>
          started_at: string
          ended_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          agent_id?: string | null
          visitor_id?: string | null
          type: 'client' | 'agent' | 'agency'
          channel: 'text' | 'voice'
          title?: string | null
          metadata?: Record<string, unknown>
          started_at?: string
          ended_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['conversations']['Insert']>
      }
      messages: {
        Row: {
          id: string
          conversation_id: string | null
          role: 'user' | 'assistant' | 'system'
          content: string
          metadata: Record<string, unknown>
          tokens_used: number | null
          created_at: string
        }
        Insert: {
          id?: string
          conversation_id?: string | null
          role: 'user' | 'assistant' | 'system'
          content: string
          metadata?: Record<string, unknown>
          tokens_used?: number | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['messages']['Insert']>
      }
      documents: {
        Row: {
          id: string
          agent_id: string | null
          agency_id: string | null
          name: string
          file_path: string
          file_type: string
          file_size: number | null
          chunk_count: number
          status: 'pending' | 'processing' | 'ready' | 'error'
          error_message: string | null
          metadata: Record<string, unknown>
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          agent_id?: string | null
          agency_id?: string | null
          name: string
          file_path: string
          file_type: string
          file_size?: number | null
          chunk_count?: number
          status?: 'pending' | 'processing' | 'ready' | 'error'
          error_message?: string | null
          metadata?: Record<string, unknown>
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['documents']['Insert']>
      }
      document_chunks: {
        Row: {
          id: string
          document_id: string | null
          content: string
          chunk_index: number
          embedding: number[] | null
          metadata: Record<string, unknown>
          created_at: string
        }
        Insert: {
          id?: string
          document_id?: string | null
          content: string
          chunk_index: number
          embedding?: number[] | null
          metadata?: Record<string, unknown>
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['document_chunks']['Insert']>
      }
      knowledge_base: {
        Row: {
          id: string
          agent_id: string | null
          agency_id: string | null
          source_url: string
          title: string | null
          content: string
          embedding: number[] | null
          last_scraped_at: string
          metadata: Record<string, unknown>
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          agent_id?: string | null
          agency_id?: string | null
          source_url: string
          title?: string | null
          content: string
          embedding?: number[] | null
          last_scraped_at?: string
          metadata?: Record<string, unknown>
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['knowledge_base']['Insert']>
      }
      call_logs: {
        Row: {
          id: string
          conversation_id: string | null
          agent_id: string | null
          room_name: string
          participant_identity: string | null
          direction: 'inbound' | 'outbound' | null
          duration_seconds: number | null
          transcript: string | null
          summary: string | null
          recording_url: string | null
          metadata: Record<string, unknown>
          started_at: string
          ended_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          conversation_id?: string | null
          agent_id?: string | null
          room_name: string
          participant_identity?: string | null
          direction?: 'inbound' | 'outbound' | null
          duration_seconds?: number | null
          transcript?: string | null
          summary?: string | null
          recording_url?: string | null
          metadata?: Record<string, unknown>
          started_at: string
          ended_at?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['call_logs']['Insert']>
      }
    }
  }
}

// Convenience types
export type Agency = Database['public']['Tables']['agencies']['Row']
export type Agent = Database['public']['Tables']['agents']['Row']
export type Conversation = Database['public']['Tables']['conversations']['Row']
export type Message = Database['public']['Tables']['messages']['Row']
export type Document = Database['public']['Tables']['documents']['Row']
export type DocumentChunk = Database['public']['Tables']['document_chunks']['Row']
export type KnowledgeBase = Database['public']['Tables']['knowledge_base']['Row']
export type CallLog = Database['public']['Tables']['call_logs']['Row']
