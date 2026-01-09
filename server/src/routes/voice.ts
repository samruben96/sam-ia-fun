/**
 * Voice routes - LiveKit integration for voice AI
 * Handles token generation and call history
 */

import { Router, Response } from 'express'
import { AccessToken } from 'livekit-server-sdk'
import { authMiddleware, requireAgent, optionalAuth } from '../middleware/auth.js'
import { validate, voiceTokenSchema, callIdParamSchema, paginationSchema } from '../lib/validation.js'
import { asyncHandler, ApiError } from '../lib/errors.js'
import type { AuthenticatedRequest, OptionalAuthRequest, VoiceTokenResponse } from '../types/api.js'

const router = Router()

/**
 * POST /api/ia-me/voice/token
 * Generate a LiveKit room token for voice chat
 *
 * Body:
 * - roomName: string (required) - Name of the room to join
 * - participantName: string (required) - Display name for the participant
 *
 * Response:
 * - token: JWT token for LiveKit connection
 * - url: LiveKit WebSocket URL
 * - roomName: The room name
 */
router.post(
  '/token',
  optionalAuth,
  validate({ body: voiceTokenSchema }),
  asyncHandler(async (req: OptionalAuthRequest, res: Response) => {
    const { roomName, participantName } = req.body

    const apiKey = process.env.LIVEKIT_API_KEY
    const apiSecret = process.env.LIVEKIT_API_SECRET
    const livekitUrl = process.env.LIVEKIT_URL

    if (!apiKey || !apiSecret || !livekitUrl) {
      throw ApiError.serviceUnavailable('Voice features')
    }

    // Generate unique identity for the participant
    const identity = req.user
      ? `user_${req.user.id}`
      : `guest_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`

    const token = new AccessToken(apiKey, apiSecret, {
      identity,
      name: participantName,
    })

    token.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    })

    const response: VoiceTokenResponse = {
      token: await token.toJwt(),
      url: livekitUrl,
      roomName,
    }

    res.json(response)
  }),
)

/**
 * GET /api/ia-me/voice/calls
 * List call history for the authenticated agent
 *
 * Query:
 * - page: number (default: 1)
 * - limit: number (default: 20, max: 100)
 */
router.get(
  '/calls',
  authMiddleware,
  requireAgent,
  validate({ query: paginationSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { page, limit } = req.query as unknown as { page: number; limit: number }
    const { agentId } = req.user

    // TODO: Implement call history listing
    // 1. Query call_logs for agent's conversations
    // 2. Include basic metadata (duration, status)
    // 3. Paginate results

    res.json({
      data: [],
      pagination: {
        page,
        limit,
        total: 0,
        hasMore: false,
      },
    })
  }),
)

/**
 * GET /api/ia-me/voice/calls/:id
 * Get call details including transcript
 *
 * Params:
 * - id: UUID of the call
 */
router.get(
  '/calls/:id',
  authMiddleware,
  requireAgent,
  validate({ params: callIdParamSchema }),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params
    const { agentId } = req.user

    // TODO: Implement call detail retrieval
    // 1. Verify agent has access to call
    // 2. Fetch call log with transcript
    // 3. Include associated conversation

    throw ApiError.notImplemented('Call detail retrieval')
  }),
)

export default router
