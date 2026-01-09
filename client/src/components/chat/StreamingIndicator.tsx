import { cn } from '@/lib/utils'

interface StreamingIndicatorProps {
  className?: string
  variant?: 'dots' | 'cursor'
}

/**
 * Animated indicator shown while the AI is generating a response
 */
export function StreamingIndicator({
  className,
  variant = 'dots',
}: StreamingIndicatorProps) {
  if (variant === 'cursor') {
    return (
      <span
        className={cn(
          'inline-block w-2 h-5 bg-foreground/70 animate-pulse',
          className
        )}
        aria-label="AI is typing"
      />
    )
  }

  return (
    <div
      className={cn('flex items-center gap-1', className)}
      aria-label="AI is typing"
      role="status"
    >
      <span className="sr-only">AI is typing</span>
      <span
        className="w-2 h-2 rounded-full bg-muted-foreground/60 animate-bounce"
        style={{ animationDelay: '0ms' }}
      />
      <span
        className="w-2 h-2 rounded-full bg-muted-foreground/60 animate-bounce"
        style={{ animationDelay: '150ms' }}
      />
      <span
        className="w-2 h-2 rounded-full bg-muted-foreground/60 animate-bounce"
        style={{ animationDelay: '300ms' }}
      />
    </div>
  )
}
