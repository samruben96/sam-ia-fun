import Anthropic from '@anthropic-ai/sdk'

const apiKey = process.env.ANTHROPIC_API_KEY

if (!apiKey) {
  throw new Error('Missing ANTHROPIC_API_KEY environment variable')
}

export const anthropic = new Anthropic({
  apiKey,
})

// Model constants
export const CLAUDE_MODEL = 'claude-sonnet-4-20250514'
export const MAX_TOKENS = 4096
