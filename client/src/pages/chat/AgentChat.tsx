import { useNavigate } from 'react-router-dom'
import { ChatContainer } from '@/components/chat/ChatContainer'
import { useAuth } from '@/contexts/AuthContext'

/**
 * Agent Chat page - Primary chat interface for insurance agents
 * Each agent gets their own personalized AI assistant
 */
export function AgentChat() {
  const navigate = useNavigate()
  const { user } = useAuth()

  // The agentId comes from the authenticated user
  // In production, this would be the agent's ID from the agents table
  const agentId = user?.id || ''

  const handleBack = () => {
    navigate('/dashboard')
  }

  return (
    <ChatContainer
      agentId={agentId}
      title="AI Assistant"
      onBack={handleBack}
    />
  )
}
