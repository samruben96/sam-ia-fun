import { useState, useEffect, useCallback, useRef } from 'react'
import { agentApi, type AgentProfile } from '@/lib/api'
import { useAuth } from '@/contexts/AuthContext'

interface UseOnboardingReturn {
  isLoading: boolean
  needsOnboarding: boolean
  profile: AgentProfile | null
  error: Error | null
  refetch: () => Promise<void>
  markOnboardingComplete: () => void
}

// Cache key prefix for user-scoped storage
const CACHE_KEY_PREFIX = 'ia-near-me-onboarding'
const ONBOARDING_COMPLETE_KEY = 'ia-near-me-onboarding-complete'

/**
 * Get cache key scoped to a specific user
 */
function getCacheKey(userId: string): string {
  return `${CACHE_KEY_PREFIX}-${userId}`
}

/**
 * Get cached onboarding data for a user
 */
function getCache(userId: string): {
  profile: AgentProfile | null
  needsOnboarding: boolean | null
} | null {
  try {
    const cached = sessionStorage.getItem(getCacheKey(userId))
    if (cached) {
      return JSON.parse(cached)
    }
  } catch {
    // Ignore parse errors
  }
  return null
}

/**
 * Set cached onboarding data for a user
 */
function setCache(
  userId: string,
  profile: AgentProfile | null,
  needsOnboarding: boolean
): void {
  try {
    sessionStorage.setItem(
      getCacheKey(userId),
      JSON.stringify({ profile, needsOnboarding })
    )
  } catch {
    // Ignore storage errors
  }
}

/**
 * Clear the onboarding cache - call this on logout or when needed
 * If userId is provided, clears only that user's cache.
 * Otherwise, clears all onboarding caches.
 */
export function clearOnboardingCache(userId?: string): void {
  if (userId) {
    sessionStorage.removeItem(getCacheKey(userId))
    sessionStorage.removeItem(`${ONBOARDING_COMPLETE_KEY}-${userId}`)
  } else {
    // Clear all onboarding caches
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i)
      if (key?.startsWith(CACHE_KEY_PREFIX) || key?.startsWith(ONBOARDING_COMPLETE_KEY)) {
        sessionStorage.removeItem(key)
      }
    }
  }
}

// Track in-flight fetch promises per user to prevent duplicate requests
const fetchPromises = new Map<string, Promise<void>>()

/**
 * Hook to check if the current user needs to complete onboarding.
 * Uses user-scoped session storage to prevent cross-session data leaks.
 */
export function useOnboarding(): UseOnboardingReturn {
  // Get current user from auth context
  const { user } = useAuth()
  const userId = user?.id || ''

  // Check session storage first - if user just completed onboarding, skip the check
  const justCompletedOnboarding =
    userId && sessionStorage.getItem(`${ONBOARDING_COMPLETE_KEY}-${userId}`) === 'true'

  // Get cached data for this user
  const cachedData = userId ? getCache(userId) : null

  const [isLoading, setIsLoading] = useState(() => {
    // If we have cached data or just completed onboarding, don't start in loading state
    if (justCompletedOnboarding || cachedData?.needsOnboarding !== null) {
      return false
    }
    return true
  })
  const [needsOnboarding, setNeedsOnboarding] = useState(() => {
    // If user just completed onboarding, they definitely don't need it
    if (justCompletedOnboarding) {
      return false
    }
    // Use cached value if available
    return cachedData?.needsOnboarding ?? false
  })
  const [profile, setProfile] = useState<AgentProfile | null>(
    cachedData?.profile ?? null
  )
  const [error, setError] = useState<Error | null>(null)

  // Track if this instance has initiated a fetch
  const hasFetchedRef = useRef(false)
  const currentUserIdRef = useRef(userId)

  // Reset state when user changes
  useEffect(() => {
    if (userId !== currentUserIdRef.current) {
      currentUserIdRef.current = userId
      hasFetchedRef.current = false

      // Reset state for new user
      if (userId) {
        const newCachedData = getCache(userId)
        const newJustCompleted =
          sessionStorage.getItem(`${ONBOARDING_COMPLETE_KEY}-${userId}`) === 'true'

        if (newJustCompleted) {
          setNeedsOnboarding(false)
          setIsLoading(false)
        } else if (newCachedData) {
          setProfile(newCachedData.profile)
          setNeedsOnboarding(newCachedData.needsOnboarding ?? false)
          setIsLoading(false)
        } else {
          setProfile(null)
          setNeedsOnboarding(false)
          setIsLoading(true)
        }
      } else {
        // No user - reset everything
        setProfile(null)
        setNeedsOnboarding(false)
        setIsLoading(false)
      }
    }
  }, [userId])

  const checkOnboarding = useCallback(
    async (force = false) => {
      if (!userId) {
        setIsLoading(false)
        setNeedsOnboarding(false)
        return
      }

      // If user just completed onboarding via session flag, skip the API call
      if (
        !force &&
        sessionStorage.getItem(`${ONBOARDING_COMPLETE_KEY}-${userId}`) === 'true'
      ) {
        setIsLoading(false)
        setNeedsOnboarding(false)
        return
      }

      // If we have cached data and not forcing, use it
      const cachedData = getCache(userId)
      if (!force && cachedData && cachedData.needsOnboarding !== null) {
        setProfile(cachedData.profile)
        setNeedsOnboarding(cachedData.needsOnboarding)
        setIsLoading(false)
        return
      }

      // If a fetch is already in progress for this user, wait for it
      const existingPromise = fetchPromises.get(userId)
      if (existingPromise) {
        try {
          await existingPromise
          const updatedCache = getCache(userId)
          if (updatedCache) {
            setProfile(updatedCache.profile)
            setNeedsOnboarding(updatedCache.needsOnboarding ?? false)
          }
        } finally {
          setIsLoading(false)
        }
        return
      }

      setIsLoading(true)
      setError(null)

      // Create a new fetch promise that other instances can await
      const fetchPromise = (async () => {
        try {
          const response = await agentApi.getMe()
          // API may return { agent, agency, stats } or flat response
          // Extract the agent profile
          const agentData = response?.agent || response
          const agentProfile: AgentProfile | null = agentData?.id
            ? {
                id: agentData.id,
                name: agentData.name,
                phone: agentData.phone,
                bio: agentData.bio,
                specialties: agentData.specialties,
                // Use actual flag or map name existence for backward compatibility
                onboarding_completed: agentData.onboarding_completed ?? !!agentData.name,
              }
            : null

          // User needs onboarding if:
          // 1. No profile exists
          // 2. Profile exists but name is missing (required field)
          const needsSetup = !agentProfile || !agentProfile.name

          // Update user-scoped cache
          setCache(userId, agentProfile, needsSetup)

          // Update local state
          setProfile(agentProfile)
          setNeedsOnboarding(needsSetup)
        } catch (err) {
          // If we get an error fetching the profile, assume onboarding is needed
          // This handles the case where no profile exists yet
          console.error('Error checking onboarding status:', err)
          setCache(userId, null, true)
          setNeedsOnboarding(true)
          setError(err instanceof Error ? err : new Error('Failed to check profile'))
        } finally {
          fetchPromises.delete(userId)
          setIsLoading(false)
        }
      })()

      fetchPromises.set(userId, fetchPromise)
      await fetchPromise
    },
    [userId]
  )

  /**
   * Mark onboarding as complete - call this after successful onboarding submission.
   * Sets a session flag to prevent redirect loops when navigating to dashboard.
   */
  const markOnboardingComplete = useCallback(() => {
    if (!userId) return

    sessionStorage.setItem(`${ONBOARDING_COMPLETE_KEY}-${userId}`, 'true')

    // Update cache
    const currentCache = getCache(userId)
    if (currentCache) {
      setCache(userId, currentCache.profile, false)
    }

    setNeedsOnboarding(false)
  }, [userId])

  useEffect(() => {
    // Only fetch once per hook instance and when we have a user
    if (!hasFetchedRef.current && userId) {
      hasFetchedRef.current = true
      checkOnboarding()
    }
  }, [checkOnboarding, userId])

  return {
    isLoading,
    needsOnboarding,
    profile,
    error,
    refetch: () => checkOnboarding(true),
    markOnboardingComplete,
  }
}
