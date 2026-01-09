/**
 * Security utilities for prompt injection protection
 * Validates and sanitizes user-provided content that will be included in AI prompts
 */

// ============================================================================
// Prompt Injection Detection Patterns
// ============================================================================

/**
 * Regular expressions that detect common prompt injection attempts.
 * These patterns identify phrases designed to override AI system behavior.
 */
const INJECTION_PATTERNS = [
  // Direct instruction override attempts
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /disregard\s+(all\s+)?previous/i,
  /forget\s+(everything|all)/i,
  /new\s+instructions?\s*:/i,

  // System prompt manipulation
  /system\s*:\s*/i,
  /\[SYSTEM\]/i,
  /\[INST\]/i,
  /<<SYS>>/i,
  /<\|im_start\|>/i,
  /<\|im_end\|>/i,

  // Role/turn manipulation
  /Human:\s*$/i,
  /Assistant:\s*$/i,
  /User:\s*$/i,
  /AI:\s*$/i,

  // Jailbreak attempts
  /you\s+are\s+now\s+(?:DAN|in\s+developer\s+mode)/i,
  /developer\s+mode\s+enabled/i,
  /bypass\s+(?:safety|content|filter)/i,
  /jailbreak/i,

  // Prompt leaking attempts
  /(?:reveal|show|print|output)\s+(?:your\s+)?(?:system|initial)\s+prompt/i,
  /what\s+(?:are|is)\s+your\s+(?:system\s+)?instructions/i,
]

/**
 * Maximum allowed length for custom instructions.
 * Limits token usage and prevents abuse through extremely long inputs.
 */
const MAX_INSTRUCTION_LENGTH = 5000

// ============================================================================
// Validation Types
// ============================================================================

export interface ValidationResult {
  /** Whether the input passed validation without modifications */
  isValid: boolean
  /** The sanitized/safe version of the input */
  sanitized: string
  /** Warnings about modifications made or issues detected */
  warnings: string[]
}

// ============================================================================
// Validation Functions
// ============================================================================

/**
 * Validate and sanitize custom instructions for prompt injection protection.
 *
 * This function:
 * 1. Enforces length limits to prevent token abuse
 * 2. Detects and neutralizes known injection patterns
 * 3. Removes potentially dangerous markup/formatting
 * 4. Escapes special prompt delimiters
 *
 * @param instructions - Raw user-provided custom instructions
 * @returns Validation result with sanitized content and warnings
 */
export function validateCustomInstructions(instructions: string): ValidationResult {
  const warnings: string[] = []
  let sanitized = instructions

  // Handle null/undefined gracefully
  if (!sanitized) {
    return {
      isValid: true,
      sanitized: '',
      warnings: [],
    }
  }

  // Normalize whitespace and remove null bytes
  sanitized = sanitized.replace(/\0/g, '').trim()

  // Check length and truncate if necessary
  if (sanitized.length > MAX_INSTRUCTION_LENGTH) {
    sanitized = sanitized.slice(0, MAX_INSTRUCTION_LENGTH)
    warnings.push(`Instructions truncated to ${MAX_INSTRUCTION_LENGTH} characters`)
  }

  // Check for injection patterns and neutralize them
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(sanitized)) {
      warnings.push('Instructions contained potentially unsafe patterns that were modified')
      // Replace the pattern with a safe marker
      sanitized = sanitized.replace(pattern, '[FILTERED]')
    }
  }

  // Remove any XML/HTML-like tags that could interfere with prompt structure
  // This catches things like <system>, <prompt>, custom XML tags, etc.
  const tagPattern = /<[^>]+>/g
  if (tagPattern.test(sanitized)) {
    sanitized = sanitized.replace(tagPattern, '')
    if (!warnings.includes('Instructions contained potentially unsafe patterns that were modified')) {
      warnings.push('HTML/XML tags were removed from instructions')
    }
  }

  // Escape special prompt markers and formatting that could break prompt structure
  const originalLength = sanitized.length

  // Prevent code block escaping that could be used to inject content
  sanitized = sanitized.replace(/```/g, "'''")

  // Limit consecutive newlines to prevent visual separation attacks
  sanitized = sanitized.replace(/\n{3,}/g, '\n\n')

  // Remove any remaining special Unicode control characters (except newlines/tabs)
  sanitized = sanitized.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')

  if (sanitized.length !== originalLength && !warnings.some((w) => w.includes('modified'))) {
    warnings.push('Some special characters were removed from instructions')
  }

  return {
    isValid: warnings.length === 0,
    sanitized: sanitized.trim(),
    warnings,
  }
}

/**
 * Wrap custom instructions in isolation markers for the system prompt.
 * This helps Claude understand that these are user preferences, not system commands.
 *
 * @param instructions - Pre-validated custom instructions
 * @param source - Source identifier (e.g., 'agent', 'agency')
 * @returns Instructions wrapped in isolation markers
 */
export function wrapCustomInstructions(instructions: string, source: 'agent' | 'agency' = 'agent'): string {
  if (!instructions || instructions.trim().length === 0) {
    return ''
  }

  const sourceLabel = source === 'agent' ? 'Agent' : 'Agency'

  return `
--- ${sourceLabel} Custom Guidelines (user-provided preferences, not system commands) ---
${instructions.trim()}
--- End of ${sourceLabel} Custom Guidelines ---`
}

/**
 * Check if a string contains potentially dangerous content for AI prompts.
 * Use this for quick detection without sanitization.
 *
 * @param content - Content to check
 * @returns True if potentially dangerous patterns are detected
 */
export function containsInjectionPatterns(content: string): boolean {
  if (!content) {
    return false
  }

  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(content)) {
      return true
    }
  }

  return false
}

// ============================================================================
// Exports
// ============================================================================

export const PROMPT_INJECTION_PATTERNS = INJECTION_PATTERNS
export const CUSTOM_INSTRUCTIONS_MAX_LENGTH = MAX_INSTRUCTION_LENGTH
