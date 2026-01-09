/**
 * Main router - mounts all sub-routers under /api/ia-me
 */

import { Router } from 'express'
import chatRoutes from './chat.js'
import contextRoutes from './context.js'
import agentRoutes from './agents.js'
import voiceRoutes from './voice.js'
import webhookRoutes from './webhooks.js'

const router = Router()

/**
 * Mount all API routes
 * All routes are prefixed with /api/ia-me from the main app
 */

// Chat endpoints - streaming AI conversations
router.use('/chat', chatRoutes)

// Context endpoints - documents, scraping, custom instructions
router.use('/context', contextRoutes)

// Agent endpoints - profile management
router.use('/agents', agentRoutes)

// Voice endpoints - LiveKit token generation, call history
router.use('/voice', voiceRoutes)

// Webhook endpoints - external service callbacks
router.use('/webhooks', webhookRoutes)

export default router
