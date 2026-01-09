/**
 * Agent routes - Agent profile management
 * Handles agent profile retrieval and updates
 */

import { Router, Response } from 'express'
import { authMiddleware } from '../middleware/auth.js'
import { validate, updateAgentSchema } from '../lib/validation.js'
import { asyncHandler, ApiError } from '../lib/errors.js'
import { supabase } from '../lib/supabase.js'
import type { AuthenticatedRequest, GetAgentResponse, UpdateAgentResponse } from '../types/api.js'

const router = Router()

/**
 * GET /api/ia-me/agents/me
 * Get current authenticated agent's profile
 * If no agent profile exists, creates one automatically
 *
 * Response:
 * - agent: Agent profile data
 * - agency: Associated agency data
 * - stats: Usage statistics
 */
router.get(
  '/me',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id: userId, email, agentId, agencyId } = req.user

    let agent = null
    let currentAgentId = agentId

    // If agent exists, fetch the profile
    if (agentId) {
      const { data: existingAgent, error: agentError } = await supabase
        .from('agents')
        .select('*')
        .eq('id', agentId)
        .single()

      if (agentError) {
        console.error('Error fetching agent:', agentError)
        // Agent ID exists but fetch failed - try to create new one
        currentAgentId = undefined
      } else {
        agent = existingAgent
      }
    }

    // If no agent exists, create one
    if (!agent) {
      const { data: newAgent, error: createError } = await supabase
        .from('agents')
        .insert({
          user_id: userId,
          email: email,
          name: email.split('@')[0], // Default name from email
          is_active: true,
        })
        .select()
        .single()

      if (createError) {
        console.error('Error creating agent:', createError)
        throw ApiError.internal('Failed to create agent profile')
      }

      agent = newAgent
      currentAgentId = newAgent.id

      // Update req.user with the new agent ID for consistency
      req.user.agentId = newAgent.id
    }

    // Fetch associated agency
    let agency = null
    const effectiveAgencyId = agencyId || agent?.agency_id
    if (effectiveAgencyId) {
      const { data: agencyData } = await supabase
        .from('agencies')
        .select('*')
        .eq('id', effectiveAgencyId)
        .single()
      agency = agencyData
    }

    // Fetch real stats
    const [conversationsResult, documentsResult, callsResult] = await Promise.all([
      supabase
        .from('conversations')
        .select('id', { count: 'exact', head: true })
        .eq('agent_id', currentAgentId),
      supabase
        .from('documents')
        .select('id', { count: 'exact', head: true })
        .eq('agent_id', currentAgentId),
      supabase
        .from('call_logs')
        .select('id', { count: 'exact', head: true })
        .eq('agent_id', currentAgentId),
    ])

    const stats = {
      totalConversations: conversationsResult.count ?? 0,
      totalDocuments: documentsResult.count ?? 0,
      totalCalls: callsResult.count ?? 0,
    }

    const response: GetAgentResponse = {
      agent,
      agency,
      stats,
    }

    res.json(response)
  }),
)

/**
 * PUT /api/ia-me/agents/me
 * Update current authenticated agent's profile
 *
 * Body (all fields optional):
 * - name: string - Display name
 * - displayName: string - Alias for name (legacy support)
 * - phone: string - Phone number
 * - bio: string - Biography/description
 * - specialties: string[] - List of specialties
 * - customInstructions: string - Custom AI instructions
 * - avatarUrl: string - Avatar image URL
 * - greeting: string - Custom greeting message
 * - voiceEnabled: boolean - Whether voice is enabled
 * - voiceId: string - Voice ID for TTS
 * - settings: object - Additional settings
 */
router.put(
  '/me',
  authMiddleware,
  validate({ body: updateAgentSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id: userId, email, agentId } = req.user
    const updates = req.body

    let currentAgentId = agentId

    // If no agent exists, create one first (similar to GET /me behavior)
    if (!agentId) {
      const { data: newAgent, error: createError } = await supabase
        .from('agents')
        .insert({
          user_id: userId,
          email: email,
          name: email.split('@')[0],
          is_active: true,
        })
        .select()
        .single()

      if (createError) {
        console.error('Error creating agent:', createError)
        throw ApiError.internal('Failed to create agent profile')
      }

      currentAgentId = newAgent.id
      req.user.agentId = newAgent.id
    }

    // Build update object with only provided fields
    // Maps camelCase request fields to snake_case database columns
    const updateData: Record<string, unknown> = {}

    // Debug logging for troubleshooting
    console.log('[agents/me] Update request received:', {
      agentId: currentAgentId,
      fieldsProvided: Object.keys(updates),
      updates,
    })

    // Handle name (supports both 'name' and legacy 'displayName')
    if (updates.name !== undefined) {
      updateData.name = updates.name
    } else if (updates.displayName !== undefined) {
      updateData.name = updates.displayName
    }

    if (updates.phone !== undefined) {
      updateData.phone = updates.phone
    }
    if (updates.bio !== undefined) {
      updateData.bio = updates.bio
    }
    if (updates.specialties !== undefined) {
      updateData.specialties = updates.specialties
    }
    if (updates.customInstructions !== undefined) {
      updateData.custom_instructions = updates.customInstructions
    }
    if (updates.avatarUrl !== undefined) {
      updateData.avatar_url = updates.avatarUrl
    }
    if (updates.greeting !== undefined) {
      updateData.greeting = updates.greeting
    }
    if (updates.voiceEnabled !== undefined) {
      updateData.voice_enabled = updates.voiceEnabled
    }
    if (updates.voiceId !== undefined) {
      updateData.voice_id = updates.voiceId
    }
    if (updates.settings !== undefined) {
      updateData.settings = updates.settings
    }
    if (updates.onboardingCompleted !== undefined || updates.onboarding_completed !== undefined) {
      updateData.onboarding_completed = updates.onboardingCompleted ?? updates.onboarding_completed
    }

    // Debug logging for the final update data
    console.log('[agents/me] Update data to save:', {
      agentId: currentAgentId,
      updateData,
    })

    // Only perform update if there are fields to update
    if (Object.keys(updateData).length === 0) {
      // No updates provided, just fetch and return current profile
      const { data: agent, error } = await supabase
        .from('agents')
        .select('*')
        .eq('id', currentAgentId)
        .single()

      if (error) {
        console.error('Error fetching agent:', error)
        throw ApiError.internal('Failed to fetch agent profile')
      }

      const response: UpdateAgentResponse = {
        agent,
        updatedAt: agent.updated_at,
      }

      return res.json(response)
    }

    // Add updated timestamp
    updateData.updated_at = new Date().toISOString()

    // Update agent profile
    const { data: agent, error } = await supabase
      .from('agents')
      .update(updateData)
      .eq('id', currentAgentId)
      .select()
      .single()

    if (error) {
      console.error('Error updating agent:', error)
      throw ApiError.internal('Failed to update agent profile')
    }

    const response: UpdateAgentResponse = {
      agent,
      updatedAt: agent.updated_at,
    }

    res.json(response)
  }),
)

export default router
