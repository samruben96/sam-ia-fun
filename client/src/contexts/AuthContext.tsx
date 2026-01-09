import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  type ReactNode,
} from 'react'
import type { User, Session, AuthError } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { clearOnboardingCache } from '@/hooks/useOnboarding'

interface AuthContextType {
  user: User | null
  session: Session | null
  isLoading: boolean
  signIn: (email: string, password: string) => Promise<{ error: AuthError | null }>
  signUp: (
    email: string,
    password: string,
    metadata?: { name?: string }
  ) => Promise<{ error: AuthError | null; needsEmailVerification: boolean }>
  signOut: () => Promise<{ error: AuthError | null }>
  resetPassword: (email: string) => Promise<{ error: AuthError | null }>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

interface AuthProviderProps {
  children: ReactNode
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [user, setUser] = useState<User | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    // Get initial session and validate it's still valid on the server
    const initializeAuth = async () => {
      try {
        const {
          data: { session: initialSession },
        } = await supabase.auth.getSession()

        if (initialSession) {
          // Validate the session is still valid on the server
          // (handles case where user was deleted but session is cached)
          const { data: { user: validatedUser }, error } = await supabase.auth.getUser()

          if (error || !validatedUser) {
            // Session is invalid (user was deleted), sign out to clear cache
            console.log('Session invalid, clearing cached auth state')
            await supabase.auth.signOut()
            setSession(null)
            setUser(null)
          } else {
            setSession(initialSession)
            setUser(validatedUser)
          }
        } else {
          setSession(null)
          setUser(null)
        }
      } catch (error) {
        console.error('Error getting initial session:', error)
        // On error, clear the session to be safe
        await supabase.auth.signOut()
        setSession(null)
        setUser(null)
      } finally {
        setIsLoading(false)
      }
    }

    initializeAuth()

    // Listen for auth state changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession)
      setUser(newSession?.user ?? null)
      setIsLoading(false)
    })

    return () => {
      subscription.unsubscribe()
    }
  }, [])

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    })
    return { error }
  }, [])

  const signUp = useCallback(
    async (email: string, password: string, metadata?: { name?: string }) => {
      const { error, data } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: metadata,
        },
      })

      // Check if email confirmation is required
      const needsEmailVerification =
        !error && data.user && !data.session && data.user.identities?.length === 0
          ? false // User already exists
          : !error && data.user && !data.session

      return { error, needsEmailVerification: needsEmailVerification ?? false }
    },
    []
  )

  const signOut = useCallback(async () => {
    // Clear onboarding cache to ensure fresh state on next login
    clearOnboardingCache()
    const { error } = await supabase.auth.signOut()
    return { error }
  }, [])

  const resetPassword = useCallback(async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/reset-password`,
    })
    return { error }
  }, [])

  const value: AuthContextType = {
    user,
    session,
    isLoading,
    signIn,
    signUp,
    signOut,
    resetPassword,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
