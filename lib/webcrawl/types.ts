/**
 * Types for the WebCrawl v2 3-tier watchlist pipeline.
 * Pure TypeScript definitions — safe for client components and server routes.
 */

export type WebcrawlTier = 'auto' | 'rss_sitemap' | 'firecrawl' | 'browser_agent'

export type WebcrawlCategory = 'primary_lab' | 'research' | 'publication' | 'dashboard' | 'design'

export interface WebcrawlSource {
  id: string
  name: string
  url: string
  feedUrl?: string | null
  sitemapUrl?: string | null
  category: WebcrawlCategory
  tier: WebcrawlTier
  enabled: boolean
  topicHint?: string | null
  maxItemsPerRun?: number
  historicalCount?: number
  lastCheckedAt?: string | null
  lastStatus?: 'ok' | 'empty' | 'error' | null
  lastError?: string | null
  lastArticlesFound?: number
  lastArticlesKept?: number
}

export type DiscoveryMethod =
  | 'rss'
  | 'sitemap'
  | 'firecrawl_map'
  | 'html_links'
  | 'browser_agent'
  | 'exa'

export type ExtractionMethod =
  | 'feed'
  | 'readability'
  | 'jina'
  | 'markdown_new'
  | 'firecrawl'
  | 'browser_agent'

export interface DiscoveredCandidate {
  url: string
  title?: string | null
  publishedAt?: string | null
  snippet?: string | null
  discoveredVia: DiscoveryMethod
}

export interface ExtractedPage {
  url: string
  title: string
  content: string
  publishedAt?: string | null
  extractedVia: ExtractionMethod
}

export interface TriagedArticle {
  url: string
  title: string
  summary: string
  keyFacts: string[]
  content: string
  publishedAt: string | null
  relevanceScore: number
  keep: boolean
  reason: string
  language: string
  sourceId: string
  sourceName: string
  category: WebcrawlCategory
  tierUsed: string
}

export interface WebcrawlSourceRunResult {
  sourceId: string
  sourceName: string
  tier: WebcrawlTier
  status: 'ok' | 'empty' | 'error' | 'skipped_local_worker' | 'skipped_budget'
  discoveredVia: DiscoveryMethod | null
  candidatesFound: number
  newCandidates: number
  extracted: number
  triagedKept: number
  saved: number
  queued: number
  skippedDuplicate: number
  skippedRejected: number
  durationMs: number
  error?: string
}

export interface WebcrawlRunReport {
  startedAt: string
  finishedAt: string
  dryRun: boolean
  totalSources: number
  sourcesProcessed: number
  totalCandidates: number
  totalExtracted: number
  totalKept: number
  totalSaved: number
  totalQueued: number
  totalSkippedDuplicate: number
  totalErrors: number
  results: WebcrawlSourceRunResult[]
}

export interface ExaRadarQuery {
  id: string
  label: string
  query: string
  enabled: boolean
  monitorId?: string | null
}

export interface ExaRadarConfig {
  enabled: boolean
  queries: ExaRadarQuery[]
  lastRunAt?: string | null
  lastKeptCount?: number
}

export interface WebcrawlCapabilities {
  firecrawl: boolean
  jina: boolean
  jinaKey: boolean
  exa: boolean
  anthropic: boolean
}
