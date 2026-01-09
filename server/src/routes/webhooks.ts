/**
 * Webhook routes - External service callbacks
 * Handles webhooks from LiveKit and other services
 */

import { Router, Request, Response } from 'express'
import { asyncHandler, ApiError } from '../lib/errors.js'
import type { LiveKitWebhookEvent } from '../types/api.js'

const router = Router()

/**
 * POST /api/ia-me/webhooks/livekit
 * Handle LiveKit webhook events
 *
 * Events:
 * - room_started: New room created
 * - room_finished: Room ended
 * - participant_joined: User joined room
 * - participant_left: User left room
 * - track_published: Media track published
 * - track_unpublished: Media track removed
 *
 * Note: In production, verify webhook signature using LiveKit API secret
 */
router.post(
  '/livekit',
  asyncHandler(async (req: Request, res: Response) => {
    const event = req.body as LiveKitWebhookEvent

    // TODO: Verify webhook signature
    // const signature = req.headers['authorization']
    // Verify using LiveKit's WebhookReceiver

    console.log(`[LiveKit Webhook] Event: ${event.event}`, {
      room: event.room?.name,
      participant: event.participant?.identity,
      timestamp: event.createdAt,
    })

    // Handle different event types
    switch (event.event) {
      case 'room_started':
        // TODO: Create call_log record
        // Store room.name, room.sid, started timestamp
        console.log(`Room started: ${event.room?.name}`)
        break

      case 'room_finished':
        // TODO: Update call_log with end time, calculate duration
        console.log(`Room finished: ${event.room?.name}`)
        break

      case 'participant_joined':
        // TODO: Log participant join
        console.log(`Participant joined: ${event.participant?.identity} in ${event.room?.name}`)
        break

      case 'participant_left':
        // TODO: Log participant leave
        console.log(`Participant left: ${event.participant?.identity} from ${event.room?.name}`)
        break

      case 'track_published':
        // TODO: Handle track events if needed
        console.log(`Track published in ${event.room?.name}`)
        break

      case 'track_unpublished':
        console.log(`Track unpublished in ${event.room?.name}`)
        break

      default:
        console.log(`Unhandled LiveKit event: ${event.event}`)
    }

    // Acknowledge receipt
    res.status(200).json({ received: true })
  }),
)

/**
 * POST /api/ia-me/webhooks/stripe
 * Handle Stripe webhook events (for future billing features)
 *
 * Note: Placeholder for future implementation
 */
router.post(
  '/stripe',
  asyncHandler(async (req: Request, res: Response) => {
    // TODO: Implement Stripe webhook handling
    // 1. Verify webhook signature
    // 2. Handle checkout.session.completed
    // 3. Handle subscription events

    throw ApiError.notImplemented('Stripe webhooks')
  }),
)

export default router
