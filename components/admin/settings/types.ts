export interface ModelInfo {
  id: string
  name: string
  provider: 'anthropic' | 'openai' | 'google'
  pricing: { input: number; output: number }
  category?: 'text' | 'image'
}

export interface ApiKeyTestResult {
  valid: boolean
  error?: string
  lastChars?: string
}

export interface ApiKeyTestResults {
  anthropic: ApiKeyTestResult
  google: ApiKeyTestResult
  openai: ApiKeyTestResult
}

export interface GmailStatus {
  connected: boolean
  email: string | null
  expectedEmail?: string
  messagesTotal?: number
  error?: string
}

export interface ScheduleConfig {
  /** IANA-Zone, in der alle Uhrzeiten gelten (2026-10-18); fehlt → Europe/Berlin. */
  timezone?: string
  newsletterFetch: {
    enabled: boolean
    hour: number
    minute: number
    hours?: number[]
  }
  webcrawlFetch: {
    enabled: boolean
    hour: number
    minute: number
  }
  dailyAnalysis: {
    enabled: boolean
    hour: number
    minute: number
  }
  postGeneration: {
    enabled: boolean
    hour: number
    minute: number
    maxItems?: number
  }
  newsletterSend: {
    enabled: boolean
    hour: number
    minute: number
  }
}

export const IMAGE_USE_CASES = new Set(['image_generation'])

const FAVORITE_MODEL_PREFIXES = [
  'google/gemini-3-pro-image',
  'google/gemini-nano-banana-3',
  'openai/gpt-image-2',
]

export function isFavoriteModel(id: string): boolean {
  return FAVORITE_MODEL_PREFIXES.some(prefix => id === prefix || id.startsWith(prefix + '-'))
}

export const USE_CASE_GROUPS: Array<{ title: string; useCases: string[] }> = [
  {
    title: 'Content-Erstellung',
    useCases: ['ghostwriter', 'ghostwriter_take', 'ghostwriter_delta', 'article_planning', 'proofreading', 'enrich', 'leitartikel', 'leitartikel_mattes', 'wrapup', 'wrapup_research', 'agent_house'],
  },
  {
    title: 'Analyse & Verarbeitung',
    useCases: ['synthesis_scoring', 'edit_analysis', 'pattern_extraction', 'subscription_detect', 'comment_moderation', 'agent_comment_translation', 'search_rerank', 'techmeme_relevance'],
  },
  {
    title: 'Rankings (Synthszr Charts)',
    useCases: ['ranking_extract', 'ranking_attribution_qa', 'ranking_validity_qa', 'ranking_categorize', 'ranking_research'],
  },
  {
    title: 'Fachbegriff-Lexikon',
    useCases: ['glossary_candidate_identification', 'glossary_generation', 'glossary_readability_qa', 'glossary_news_context', 'glossary_mention_context_qa', 'glossary_product_assignment', 'glossary_review', 'glossary_translation'],
  },
  {
    title: 'Podcast',
    useCases: ['podcast_script', 'podcast_regie', 'podcast_texture', 'podcast_modes', 'podcast_show_notes', 'podcast_intermezzo', 'podcast_memory', 'podcast_episode', 'podcast_metadata_translation'],
  },
  {
    title: 'Bildgenerierung',
    useCases: ['image_generation'],
  },
]

export const DEFAULT_TIMEZONE = 'Europe/Berlin'

export const DEFAULT_SCHEDULE: ScheduleConfig = {
  timezone: DEFAULT_TIMEZONE,
  newsletterFetch: { enabled: true, hour: 4, minute: 0 },
  webcrawlFetch: { enabled: true, hour: 4, minute: 30 },
  dailyAnalysis: { enabled: true, hour: 5, minute: 0 },
  postGeneration: { enabled: false, hour: 9, minute: 0, maxItems: 3 },
  newsletterSend: { enabled: false, hour: 9, minute: 30 },
}

export const HOURS = Array.from({ length: 24 }, (_, i) => i)
export const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5)

export function formatPricing(model: ModelInfo): string {
  if (model.pricing.input === 0 && model.pricing.output === 0) return ''
  return `$${model.pricing.input}/$${model.pricing.output}`
}
