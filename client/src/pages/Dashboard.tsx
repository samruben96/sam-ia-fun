import { useAuth } from '@/contexts/AuthContext'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { toast } from '@/hooks/useToast'
import { LogOut, MessageSquare, Settings, BookOpen } from 'lucide-react'

export function Dashboard() {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()

  const handleSignOut = async () => {
    const { error } = await signOut()
    if (error) {
      toast({
        title: 'Error',
        description: 'Failed to sign out. Please try again.',
        variant: 'destructive',
      })
    } else {
      navigate('/login', { replace: true })
    }
  }

  const displayName = user?.user_metadata?.name || user?.email || 'User'

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="border-b">
        <div className="container mx-auto px-4 py-4 flex items-center justify-between">
          <h1 className="text-xl font-bold text-foreground">IA Near Me</h1>
          <div className="flex items-center gap-4">
            <span className="text-sm text-muted-foreground hidden sm:block">
              {displayName}
            </span>
            <Button variant="ghost" size="icon" onClick={handleSignOut}>
              <LogOut className="h-4 w-4" />
              <span className="sr-only">Sign out</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="container mx-auto px-4 py-8">
        <div className="mb-8">
          <h2 className="text-3xl font-bold tracking-tight">
            Welcome back, {displayName.split(' ')[0]}!
          </h2>
          <p className="text-muted-foreground mt-2">
            Here's an overview of your AI assistant activity.
          </p>
        </div>

        {/* Quick Actions */}
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 mb-8">
          <Button
            variant="outline"
            className="h-auto py-6 flex flex-col items-center gap-2"
            onClick={() => navigate('/chat')}
          >
            <MessageSquare className="h-8 w-8" />
            <div className="text-center">
              <p className="font-medium">Start Chat</p>
              <p className="text-xs text-muted-foreground">
                Chat with your AI assistant
              </p>
            </div>
          </Button>
          <Button
            variant="outline"
            className="h-auto py-6 flex flex-col items-center gap-2"
            onClick={() => navigate('/settings?tab=knowledge')}
          >
            <BookOpen className="h-8 w-8" />
            <div className="text-center">
              <p className="font-medium">Knowledge Base</p>
              <p className="text-xs text-muted-foreground">
                Upload documents and customize AI
              </p>
            </div>
          </Button>
          <Button
            variant="outline"
            className="h-auto py-6 flex flex-col items-center gap-2"
            onClick={() => navigate('/settings')}
          >
            <Settings className="h-8 w-8" />
            <div className="text-center">
              <p className="font-medium">Settings</p>
              <p className="text-xs text-muted-foreground">
                Configure your account
              </p>
            </div>
          </Button>
        </div>

        {/* Placeholder Stats */}
        <div className="grid gap-4 md:grid-cols-3">
          <div className="rounded-lg border bg-card p-6">
            <h3 className="text-sm font-medium text-muted-foreground">
              Total Conversations
            </h3>
            <p className="text-3xl font-bold mt-2">0</p>
          </div>
          <div className="rounded-lg border bg-card p-6">
            <h3 className="text-sm font-medium text-muted-foreground">
              Messages This Week
            </h3>
            <p className="text-3xl font-bold mt-2">0</p>
          </div>
          <div className="rounded-lg border bg-card p-6">
            <h3 className="text-sm font-medium text-muted-foreground">
              Voice Calls
            </h3>
            <p className="text-3xl font-bold mt-2">0</p>
          </div>
        </div>
      </main>
    </div>
  )
}
