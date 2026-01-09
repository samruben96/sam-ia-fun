/**
 * Web Scraper Service
 * Handles URL scraping, content extraction, and knowledge base storage
 */

import * as cheerio from 'cheerio'
import { supabase } from '../lib/supabase.js'
import { generateEmbedding, chunkText } from './rag.js'

// ============================================================================
// Types
// ============================================================================

export interface ScrapedContent {
  url: string
  title: string
  content: string
  description?: string
  metadata: {
    wordCount: number
    charCount: number
    scrapedAt: string
  }
}

export interface KnowledgeBaseEntry {
  id: string
  agent_id: string | null
  agency_id: string | null
  source_url: string
  title: string | null
  content: string
  last_scraped_at: string
  metadata: Record<string, unknown>
  created_at: string
  updated_at: string
}

export interface ScrapeResult {
  id: string
  title: string
  url: string
  wordCount: number
  status: 'success' | 'error'
  error?: string
}

// ============================================================================
// Configuration
// ============================================================================

const SCRAPE_CONFIG = {
  // Maximum content length to store
  maxContentLength: 100000,
  // Request timeout in ms
  requestTimeout: 30000,
  // User agent for requests
  userAgent: 'Mozilla/5.0 (compatible; IANearMeBot/1.0; +https://ianear.me/bot)',
  // Elements to remove from scraped content
  removeElements: [
    'script',
    'style',
    'nav',
    'footer',
    'header',
    'aside',
    'form',
    'iframe',
    'noscript',
    'svg',
    'canvas',
    'video',
    'audio',
    '[role="navigation"]',
    '[role="banner"]',
    '[role="contentinfo"]',
    '.advertisement',
    '.ads',
    '.cookie-notice',
    '.popup',
    '.modal',
  ],
  // Selectors to try for main content (in order of preference)
  mainContentSelectors: [
    'main',
    'article',
    '[role="main"]',
    '.content',
    '#content',
    '.main-content',
    '#main-content',
    '.post-content',
    '.article-content',
    '.entry-content',
  ],
}

// ============================================================================
// SSRF Protection - Domain and IP Blocklist
// ============================================================================

/**
 * SECURITY: Blocked hostnames that could be used for SSRF attacks
 * These include localhost variants, cloud metadata endpoints, and internal services
 */
const BLOCKED_HOSTS = [
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '[::1]',
  'metadata.google.internal',
  'metadata.goog',
  '169.254.169.254',      // AWS/GCP/Azure metadata endpoint
  'metadata',
  'kubernetes.default',
  'kubernetes.default.svc',
  'kubernetes.default.svc.cluster.local',
]

/**
 * SECURITY: Blocked IP ranges that could be used for SSRF attacks
 * Includes private networks, link-local, loopback, and cloud metadata
 */
const BLOCKED_IP_PATTERNS = [
  /^10\./,                              // 10.0.0.0/8 (Private Class A)
  /^172\.(1[6-9]|2[0-9]|3[0-1])\./,     // 172.16.0.0/12 (Private Class B)
  /^192\.168\./,                         // 192.168.0.0/16 (Private Class C)
  /^169\.254\./,                         // 169.254.0.0/16 (Link-local / APIPA)
  /^127\./,                              // 127.0.0.0/8 (Loopback)
  /^0\./,                                // 0.0.0.0/8 (Current network)
  /^100\.(6[4-9]|[7-9][0-9]|1[0-2][0-7])\./,  // 100.64.0.0/10 (Carrier-grade NAT)
  /^192\.0\.0\./,                        // 192.0.0.0/24 (IETF Protocol Assignments)
  /^192\.0\.2\./,                        // 192.0.2.0/24 (TEST-NET-1)
  /^198\.51\.100\./,                     // 198.51.100.0/24 (TEST-NET-2)
  /^203\.0\.113\./,                      // 203.0.113.0/24 (TEST-NET-3)
  /^fc[0-9a-f]{2}:/i,                    // fc00::/7 (IPv6 Unique local address)
  /^fe80:/i,                             // fe80::/10 (IPv6 Link-local)
  /^::1$/,                               // IPv6 Loopback
  /^::$/,                                // IPv6 Unspecified
]

/**
 * SECURITY: Check if a hostname is blocked for SSRF protection
 * @param hostname - The hostname to check
 * @returns true if the hostname is blocked
 */
function isBlockedHost(hostname: string): boolean {
  const normalizedHost = hostname.toLowerCase().trim()

  // Check direct hostname matches
  if (BLOCKED_HOSTS.includes(normalizedHost)) {
    return true
  }

  // Check if hostname is an IP address matching blocked patterns
  for (const pattern of BLOCKED_IP_PATTERNS) {
    if (pattern.test(normalizedHost)) {
      return true
    }
  }

  // Check for suspicious hostname patterns that might bypass DNS
  if (normalizedHost.endsWith('.internal') ||
      normalizedHost.endsWith('.local') ||
      normalizedHost.endsWith('.localhost') ||
      normalizedHost.includes('metadata')) {
    return true
  }

  return false
}

// ============================================================================
// URL Validation
// ============================================================================

/**
 * Validate and normalize a URL
 * SECURITY: Includes SSRF protection via domain blocklist
 */
export function validateUrl(url: string): string {
  try {
    const parsed = new URL(url)

    // Only allow http and https
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('Only HTTP and HTTPS URLs are supported')
    }

    // SECURITY: Check hostname against blocklist for SSRF protection
    if (isBlockedHost(parsed.hostname)) {
      throw new Error('Access to internal or restricted addresses is not allowed')
    }

    // SECURITY: Block URLs with credentials
    if (parsed.username || parsed.password) {
      throw new Error('URLs with credentials are not allowed')
    }

    // SECURITY: Block non-standard ports that might be used to probe internal services
    const port = parsed.port ? parseInt(parsed.port, 10) : null
    if (port && port !== 80 && port !== 443) {
      throw new Error('Only standard HTTP/HTTPS ports (80, 443) are allowed')
    }

    // Normalize to https if http
    if (parsed.protocol === 'http:') {
      parsed.protocol = 'https:'
    }

    return parsed.toString()
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error('Invalid URL format')
    }
    throw error
  }
}

/**
 * Check if URL is accessible
 */
export async function checkUrlAccessibility(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      headers: {
        'User-Agent': SCRAPE_CONFIG.userAgent,
      },
      signal: AbortSignal.timeout(10000),
    })

    return response.ok
  } catch {
    return false
  }
}

// ============================================================================
// Content Scraping
// ============================================================================

/**
 * Scrape content from a URL
 */
export async function scrapeUrl(url: string): Promise<ScrapedContent> {
  const normalizedUrl = validateUrl(url)

  const response = await fetch(normalizedUrl, {
    headers: {
      'User-Agent': SCRAPE_CONFIG.userAgent,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.5',
    },
    signal: AbortSignal.timeout(SCRAPE_CONFIG.requestTimeout),
  })

  if (!response.ok) {
    throw new Error(`Failed to fetch URL: ${response.status} ${response.statusText}`)
  }

  const contentType = response.headers.get('content-type') || ''
  if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
    throw new Error('URL does not return HTML content')
  }

  const html = await response.text()
  return parseHtmlContent(html, normalizedUrl)
}

/**
 * Parse HTML content and extract meaningful text
 */
function parseHtmlContent(html: string, url: string): ScrapedContent {
  const $ = cheerio.load(html)

  // Remove unwanted elements
  $(SCRAPE_CONFIG.removeElements.join(', ')).remove()

  // Extract metadata
  const title = extractTitle($) || url
  const description = extractDescription($)

  // Get main content
  let content = ''
  for (const selector of SCRAPE_CONFIG.mainContentSelectors) {
    const element = $(selector)
    if (element.length > 0) {
      content = extractTextContent(element, $)
      break
    }
  }

  // Fallback to body if no main content found
  if (!content) {
    content = extractTextContent($('body'), $)
  }

  // Clean and limit content
  content = cleanContent(content)
  if (content.length > SCRAPE_CONFIG.maxContentLength) {
    content = content.slice(0, SCRAPE_CONFIG.maxContentLength)
  }

  const wordCount = content.split(/\s+/).filter(Boolean).length

  return {
    url,
    title,
    content,
    description,
    metadata: {
      wordCount,
      charCount: content.length,
      scrapedAt: new Date().toISOString(),
    },
  }
}

/**
 * Extract title from HTML
 */
function extractTitle($: cheerio.CheerioAPI): string {
  // Try different title sources
  const sources = [
    $('meta[property="og:title"]').attr('content'),
    $('meta[name="twitter:title"]').attr('content'),
    $('title').text(),
    $('h1').first().text(),
  ]

  for (const source of sources) {
    if (source && source.trim()) {
      return source.trim().slice(0, 200)
    }
  }

  return ''
}

/**
 * Extract description from HTML
 */
function extractDescription($: cheerio.CheerioAPI): string | undefined {
  const sources = [
    $('meta[property="og:description"]').attr('content'),
    $('meta[name="description"]').attr('content'),
    $('meta[name="twitter:description"]').attr('content'),
  ]

  for (const source of sources) {
    if (source && source.trim()) {
      return source.trim().slice(0, 500)
    }
  }

  return undefined
}

/**
 * Extract text content from a Cheerio element
 */
function extractTextContent(element: ReturnType<cheerio.CheerioAPI>, $: cheerio.CheerioAPI): string {
  // Get text content with proper spacing
  // Use a simpler approach that works across cheerio versions
  const text = element.text()

  // Add spacing after block elements by processing the HTML
  let processedText = text

  // Replace multiple spaces/newlines with single space
  processedText = processedText
    .replace(/\s+/g, ' ')
    .trim()

  return processedText || element.text()
}

/**
 * Clean extracted content
 */
function cleanContent(content: string): string {
  return content
    // Normalize line endings
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    // Remove excessive whitespace
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    // Clean up lines
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .join('\n')
    // Final trim
    .trim()
}

// ============================================================================
// Knowledge Base Storage
// ============================================================================

/**
 * Scrape URL and store in knowledge base with embedding
 */
export async function scrapeAndStore(
  url: string,
  agentId: string,
  agencyId?: string,
): Promise<ScrapeResult> {
  try {
    // Validate URL first
    const normalizedUrl = validateUrl(url)

    // Check if URL already exists for this agent
    const { data: existing } = await supabase
      .from('knowledge_base')
      .select('id')
      .eq('source_url', normalizedUrl)
      .eq('agent_id', agentId)
      .single()

    // Scrape the content
    const scraped = await scrapeUrl(normalizedUrl)

    if (!scraped.content || scraped.content.length < 50) {
      throw new Error('Scraped content is too short or empty')
    }

    // Generate embedding for the full content
    // For very long content, we use the first portion for embedding
    const embeddingText = scraped.content.slice(0, 30000)
    const embedding = await generateEmbedding(embeddingText)

    // Prepare metadata
    const metadata = {
      ...scraped.metadata,
      description: scraped.description,
    }

    if (existing) {
      // Update existing entry
      const { error } = await supabase
        .from('knowledge_base')
        .update({
          title: scraped.title,
          content: scraped.content,
          embedding,
          last_scraped_at: new Date().toISOString(),
          metadata,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.id)

      if (error) {
        throw new Error(`Failed to update knowledge base: ${error.message}`)
      }

      return {
        id: existing.id,
        title: scraped.title,
        url: normalizedUrl,
        wordCount: scraped.metadata.wordCount,
        status: 'success',
      }
    } else {
      // Insert new entry
      const { data, error } = await supabase
        .from('knowledge_base')
        .insert({
          agent_id: agentId,
          agency_id: agencyId || null,
          source_url: normalizedUrl,
          title: scraped.title,
          content: scraped.content,
          embedding,
          last_scraped_at: new Date().toISOString(),
          metadata,
        })
        .select('id, title')
        .single()

      if (error) {
        throw new Error(`Failed to insert knowledge base entry: ${error.message}`)
      }

      return {
        id: data.id,
        title: data.title || scraped.title,
        url: normalizedUrl,
        wordCount: scraped.metadata.wordCount,
        status: 'success',
      }
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred'
    console.error('Error in scrapeAndStore:', errorMessage)

    return {
      id: '',
      title: '',
      url,
      wordCount: 0,
      status: 'error',
      error: errorMessage,
    }
  }
}

/**
 * Refresh/re-scrape an existing knowledge base entry
 */
export async function refreshKnowledgeEntry(
  entryId: string,
  agentId: string,
): Promise<ScrapeResult> {
  // Get existing entry
  const { data: entry, error } = await supabase
    .from('knowledge_base')
    .select('source_url')
    .eq('id', entryId)
    .eq('agent_id', agentId)
    .single()

  if (error || !entry) {
    throw new Error('Knowledge base entry not found')
  }

  // Re-scrape the URL
  return scrapeAndStore(entry.source_url, agentId)
}

// ============================================================================
// Knowledge Base Management
// ============================================================================

/**
 * Delete a knowledge base entry
 */
export async function deleteKnowledgeEntry(
  entryId: string,
  agentId: string,
): Promise<void> {
  const { error } = await supabase
    .from('knowledge_base')
    .delete()
    .eq('id', entryId)
    .eq('agent_id', agentId)

  if (error) {
    console.error('Error deleting knowledge entry:', error)
    throw new Error('Failed to delete knowledge base entry')
  }
}

/**
 * Get a knowledge base entry by ID
 */
export async function getKnowledgeEntry(
  entryId: string,
  agentId: string,
): Promise<KnowledgeBaseEntry | null> {
  const { data, error } = await supabase
    .from('knowledge_base')
    .select('*')
    .eq('id', entryId)
    .eq('agent_id', agentId)
    .single()

  if (error) {
    if (error.code === 'PGRST116') {
      return null
    }
    throw error
  }

  return data as KnowledgeBaseEntry
}

/**
 * List knowledge base entries for an agent with pagination
 */
export async function listKnowledgeEntries(
  agentId: string,
  agencyId?: string,
  options: { page?: number; limit?: number } = {},
): Promise<{ entries: KnowledgeBaseEntry[]; total: number }> {
  const { page = 1, limit = 20 } = options
  const offset = (page - 1) * limit

  // Count query
  let countQuery = supabase
    .from('knowledge_base')
    .select('*', { count: 'exact', head: true })

  if (agencyId) {
    countQuery = countQuery.or(`agent_id.eq.${agentId},agency_id.eq.${agencyId}`)
  } else {
    countQuery = countQuery.eq('agent_id', agentId)
  }

  const { count, error: countError } = await countQuery

  if (countError) {
    console.error('Error counting knowledge entries:', countError)
    throw new Error('Failed to count knowledge base entries')
  }

  // Data query
  let query = supabase
    .from('knowledge_base')
    .select('id, agent_id, agency_id, source_url, title, last_scraped_at, metadata, created_at, updated_at')
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1)

  if (agencyId) {
    query = query.or(`agent_id.eq.${agentId},agency_id.eq.${agencyId}`)
  } else {
    query = query.eq('agent_id', agentId)
  }

  const { data, error } = await query

  if (error) {
    console.error('Error listing knowledge entries:', error)
    throw new Error('Failed to list knowledge base entries')
  }

  // Add empty content field for type compatibility
  const entries = (data || []).map(entry => ({
    ...entry,
    content: '', // Content not loaded in list view for performance
  })) as KnowledgeBaseEntry[]

  return {
    entries,
    total: count || 0,
  }
}

/**
 * Verify ownership of a knowledge base entry
 */
export async function verifyKnowledgeEntryOwnership(
  entryId: string,
  agentId: string,
  agencyId?: string,
): Promise<boolean> {
  const { data } = await supabase
    .from('knowledge_base')
    .select('agent_id, agency_id')
    .eq('id', entryId)
    .single()

  if (!data) {
    return false
  }

  if (data.agent_id === agentId) {
    return true
  }

  if (agencyId && data.agency_id === agencyId) {
    return true
  }

  return false
}

// ============================================================================
// Batch Operations
// ============================================================================

/**
 * Scrape multiple URLs in parallel
 */
export async function scrapeMultipleUrls(
  urls: string[],
  agentId: string,
  agencyId?: string,
  concurrency: number = 3,
): Promise<ScrapeResult[]> {
  const results: ScrapeResult[] = []

  // Process in batches
  for (let i = 0; i < urls.length; i += concurrency) {
    const batch = urls.slice(i, i + concurrency)
    const batchResults = await Promise.all(
      batch.map(url => scrapeAndStore(url, agentId, agencyId)),
    )
    results.push(...batchResults)
  }

  return results
}

/**
 * Get scraping statistics for an agent
 */
export async function getScrapingStats(agentId: string): Promise<{
  totalEntries: number
  totalWordCount: number
  lastScrapedAt: string | null
}> {
  const { data, error } = await supabase
    .from('knowledge_base')
    .select('metadata, last_scraped_at')
    .eq('agent_id', agentId)

  if (error) {
    console.error('Error getting scraping stats:', error)
    return {
      totalEntries: 0,
      totalWordCount: 0,
      lastScrapedAt: null,
    }
  }

  const entries = data || []
  const totalWordCount = entries.reduce((sum, entry) => {
    const wordCount = (entry.metadata as { wordCount?: number })?.wordCount || 0
    return sum + wordCount
  }, 0)

  const lastScrapedAt = entries.length > 0
    ? entries.sort((a, b) =>
        new Date(b.last_scraped_at).getTime() - new Date(a.last_scraped_at).getTime(),
      )[0].last_scraped_at
    : null

  return {
    totalEntries: entries.length,
    totalWordCount,
    lastScrapedAt,
  }
}
