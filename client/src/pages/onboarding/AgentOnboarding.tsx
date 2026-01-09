import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { agentApi, type AgentProfile } from '@/lib/api'
import { useOnboarding } from '@/hooks/useOnboarding'
import { toast } from '@/hooks/useToast'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import {
  AgentProfileForm,
  type AgentProfileFormData,
} from '@/components/onboarding/AgentProfileForm'
import { CheckCircle2, UserCircle, Sparkles } from 'lucide-react'

type OnboardingStep = 'loading' | 'profile' | 'complete'

export function AgentOnboarding() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { markOnboardingComplete } = useOnboarding()
  const [step, setStep] = useState<OnboardingStep>('loading')
  const [existingProfile, setExistingProfile] = useState<AgentProfile | null>(
    null
  )
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    checkAgentProfile()
  }, [])

  const checkAgentProfile = async () => {
    try {
      const response = await agentApi.getMe()
      // API may return { agent, agency, stats } or flat response - extract the agent
      const agentData = response?.agent || response

      // Check if profile exists and is complete
      if (agentData?.id && agentData.onboarding_completed) {
        // Already onboarded, redirect to dashboard
        navigate('/dashboard/chat', { replace: true })
        return
      }

      // Profile exists but incomplete - allow editing
      if (agentData?.id) {
        setExistingProfile({
          id: agentData.id,
          name: agentData.name,
          phone: agentData.phone,
          bio: agentData.bio,
          specialties: agentData.specialties,
          onboarding_completed: agentData.onboarding_completed,
        })
      }

      setStep('profile')
    } catch (error) {
      // No profile exists or error - show profile form
      console.error('Error checking agent profile:', error)
      setStep('profile')
    }
  }

  const handleProfileSubmit = async (data: AgentProfileFormData) => {
    setIsSubmitting(true)

    try {
      await agentApi.updateMe({
        name: data.name,
        phone: data.phone || null,
        bio: data.bio || null,
        specialties: data.specialties,
        onboarding_completed: true,
      })

      // Mark onboarding as complete BEFORE showing success state
      // This prevents the redirect loop when navigating to dashboard
      markOnboardingComplete()

      setStep('complete')

      toast({
        title: 'Profile created successfully!',
        description: 'Your AI assistant is ready to help you.',
      })

      // Brief delay to show success state, then redirect
      setTimeout(() => {
        navigate('/dashboard/chat', { replace: true })
      }, 1500)
    } catch (error) {
      console.error('Error updating profile:', error)
      toast({
        title: 'Error',
        description:
          error instanceof Error
            ? error.message
            : 'Failed to save profile. Please try again.',
        variant: 'destructive',
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  // Loading state
  if (step === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <Spinner size="lg" />
          <p className="text-muted-foreground text-sm">
            Checking your profile...
          </p>
        </div>
      </div>
    )
  }

  // Completion state
  if (step === 'complete') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md">
          <CardContent className="pt-6">
            <div className="flex flex-col items-center text-center gap-4">
              <div className="h-16 w-16 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center">
                <CheckCircle2 className="h-8 w-8 text-green-600 dark:text-green-400" />
              </div>
              <div>
                <h2 className="text-xl font-semibold">You're all set!</h2>
                <p className="text-muted-foreground mt-1">
                  Redirecting you to your AI assistant...
                </p>
              </div>
              <Spinner size="sm" />
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  // Profile form
  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="border-b">
        <div className="container mx-auto px-4 py-4">
          <h1 className="text-xl font-bold text-foreground">IA Near Me</h1>
        </div>
      </header>

      {/* Main Content */}
      <main className="container mx-auto px-4 py-8 max-w-2xl">
        {/* Progress Indicator */}
        <div className="mb-8">
          <div className="flex items-center justify-center gap-2 mb-2">
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-full bg-primary flex items-center justify-center">
                <UserCircle className="h-4 w-4 text-primary-foreground" />
              </div>
              <span className="text-sm font-medium">Profile Setup</span>
            </div>
            <div className="h-px w-8 bg-border" />
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center">
                <Sparkles className="h-4 w-4 text-muted-foreground" />
              </div>
              <span className="text-sm text-muted-foreground">
                AI Assistant
              </span>
            </div>
          </div>
        </div>

        {/* Welcome Message */}
        <div className="text-center mb-8">
          <h2 className="text-3xl font-bold tracking-tight">
            Welcome{user?.user_metadata?.name ? `, ${user.user_metadata.name.split(' ')[0]}` : ''}!
          </h2>
          <p className="text-muted-foreground mt-2 max-w-md mx-auto">
            Let's set up your agent profile. This helps personalize your AI
            assistant to better serve your clients.
          </p>
        </div>

        {/* Profile Form Card */}
        <Card>
          <CardHeader>
            <CardTitle>Agent Profile</CardTitle>
            <CardDescription>
              Tell us about yourself and your areas of expertise. This
              information helps your AI assistant provide better responses.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AgentProfileForm
              initialData={
                existingProfile
                  ? {
                      name:
                        existingProfile.name ||
                        user?.user_metadata?.name ||
                        '',
                      phone: existingProfile.phone || '',
                      bio: existingProfile.bio || '',
                      specialties: (existingProfile.specialties || []) as AgentProfileFormData['specialties'],
                    }
                  : {
                      name: user?.user_metadata?.name || '',
                    }
              }
              onSubmit={handleProfileSubmit}
              isSubmitting={isSubmitting}
            />
          </CardContent>
        </Card>

        {/* Helper Text */}
        <p className="text-center text-xs text-muted-foreground mt-6">
          You can always update your profile later in Settings.
        </p>
      </main>
    </div>
  )
}
