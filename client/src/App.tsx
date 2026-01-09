import { Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider } from '@/contexts/AuthContext'
import { ProtectedRoute } from '@/components/auth/ProtectedRoute'
import { OnboardingGuard } from '@/components/onboarding/OnboardingGuard'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Toaster } from '@/components/ui/toaster'

// Auth pages
import { Login } from '@/pages/auth/Login'
import { SignUp } from '@/pages/auth/SignUp'

// Onboarding
import { AgentOnboarding } from '@/pages/onboarding/AgentOnboarding'

// Protected pages
import { Dashboard } from '@/pages/Dashboard'
import { Chat } from '@/pages/Chat'
import { Settings } from '@/pages/Settings'

function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <Routes>
          {/* Public routes */}
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<SignUp />} />

          {/* Onboarding route - protected but without onboarding guard */}
          <Route
            path="/onboarding"
            element={
              <ProtectedRoute>
                <ErrorBoundary>
                  <AgentOnboarding />
                </ErrorBoundary>
              </ProtectedRoute>
            }
          />

          {/* Protected routes with onboarding check */}
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <OnboardingGuard>
                  <ErrorBoundary>
                    <Dashboard />
                  </ErrorBoundary>
                </OnboardingGuard>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/chat"
            element={
              <ProtectedRoute>
                <OnboardingGuard>
                  <ErrorBoundary>
                    <Chat />
                  </ErrorBoundary>
                </OnboardingGuard>
              </ProtectedRoute>
            }
          />
          <Route
            path="/chat"
            element={
              <ProtectedRoute>
                <OnboardingGuard>
                  <ErrorBoundary>
                    <Chat />
                  </ErrorBoundary>
                </OnboardingGuard>
              </ProtectedRoute>
            }
          />
          <Route
            path="/settings"
            element={
              <ProtectedRoute>
                <OnboardingGuard>
                  <ErrorBoundary>
                    <Settings />
                  </ErrorBoundary>
                </OnboardingGuard>
              </ProtectedRoute>
            }
          />

          {/* Redirect root to dashboard (will redirect to login if not authenticated) */}
          <Route path="/" element={<Navigate to="/dashboard" replace />} />

          {/* Catch-all redirect */}
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
        <Toaster />
      </AuthProvider>
    </ErrorBoundary>
  )
}

export default App
