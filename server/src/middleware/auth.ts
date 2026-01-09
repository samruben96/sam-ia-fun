import { Request, Response, NextFunction } from 'express'
import { supabase } from '../lib/supabase.js'

// Extend Express Request to include user info
declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string
        email: string
        agentId?: string
        agencyId?: string
      }
      // SECURITY: Flag to indicate if auth was attempted but failed
      // This prevents silent auth failures from being exploited
      authFailed?: boolean
      authError?: string
    }
  }
}

/**
 * Middleware to verify JWT and attach user info to request
 */
export async function authMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const authHeader = req.headers.authorization

    if (!authHeader?.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing authorization header' })
    }

    const token = authHeader.slice(7)

    // Verify the JWT with Supabase
    const { data: { user }, error } = await supabase.auth.getUser(token)

    if (error || !user) {
      return res.status(401).json({ error: 'Invalid or expired token' })
    }

    // Get agent info for the user
    const { data: agent } = await supabase
      .from('agents')
      .select('id, agency_id')
      .eq('user_id', user.id)
      .single()

    req.user = {
      id: user.id,
      email: user.email || '',
      agentId: agent?.id,
      agencyId: agent?.agency_id,
    }

    next()
  } catch (error) {
    console.error('Auth error:', error)
    res.status(500).json({ error: 'Authentication failed' })
  }
}

/**
 * Middleware that requires user to have an agent profile
 */
export async function requireAgent(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (!req.user?.agentId) {
    return res.status(403).json({ error: 'Agent profile required' })
  }

  next()
}

/**
 * Optional auth - attaches user if token present, but doesn't require it
 * SECURITY: Sets authFailed flag when auth is attempted but fails
 * This prevents silent failures from being exploited
 */
export async function optionalAuth(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const authHeader = req.headers.authorization

    // No auth header provided - this is allowed for optional auth
    if (!authHeader?.startsWith('Bearer ')) {
      req.authFailed = false
      return next()
    }

    const token = authHeader.slice(7)

    // SECURITY: If a token is provided but invalid, set the failure flag
    const { data: { user }, error } = await supabase.auth.getUser(token)

    if (error || !user) {
      // Auth was attempted but failed - set flag so routes can check
      req.authFailed = true
      req.authError = error?.message || 'Invalid or expired token'
      console.warn('Optional auth failed:', req.authError)
      return next()
    }

    const { data: agent } = await supabase
      .from('agents')
      .select('id, agency_id')
      .eq('user_id', user.id)
      .single()

    req.user = {
      id: user.id,
      email: user.email || '',
      agentId: agent?.id,
      agencyId: agent?.agency_id,
    }
    req.authFailed = false

    next()
  } catch (error) {
    // SECURITY: Set failure flag on error instead of silently continuing
    req.authFailed = true
    req.authError = error instanceof Error ? error.message : 'Authentication error'
    console.error('Optional auth error:', req.authError)
    next()
  }
}
