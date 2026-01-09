import { Navigate, useLocation } from 'react-router-dom'
import { useOnboarding } from '@/hooks/useOnboarding'
import { Spinner } from '@/components/ui/spinner'

interface OnboardingGuardProps {
  children: React.ReactNode
}

/**
 * Component that redirects users to onboarding if they haven't completed it.
 * Wrap protected routes with this component to ensure users complete onboarding first.
 */
export function OnboardingGuard({ children }: OnboardingGuardProps) {
  const { isLoading, needsOnboarding } = useOnboarding()
  const location = useLocation()

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <Spinner size="lg" />
          <p className="text-muted-foreground text-sm">Loading...</p>
        </div>
      </div>
    )
  }

  if (needsOnboarding) {
    // Redirect to onboarding, preserving where they wanted to go
    return <Navigate to="/onboarding" state={{ from: location }} replace />
  }

  return <>{children}</>
}
