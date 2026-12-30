export interface CombinedPost {
  id: string
  title: string
  slug: string
  excerpt: string | null
  content: Record<string, unknown>
  category: string
  status: 'draft' | 'published' | 'archived'
  created_at: string
  source: 'manual' | 'ai'
  word_count?: number | null
  ai_model?: string | null
  urlsClean?: boolean
  urlIssueCount?: number
  isLeitartikel?: boolean
  isLeitartikelMattes?: boolean
}

export function isLeitartikelMattesPost(
  post: {
    id: string
    slug: string
    title: string
  },
  mattesIds: ReadonlySet<string>,
): boolean {
  if (mattesIds.has(post.id)) return true
  if (/-leitartikel-mattes(-\d+)?$/i.test(post.slug)) return true
  if (/\(leitartikel-mattes\)\s*$/i.test(post.title)) return true
  return false
}

export function isLeitartikelPost(
  post: {
    id: string
    slug: string
    title: string
    source?: 'ai' | 'manual'
    content?: Record<string, unknown>
  },
  leitartikelIds: ReadonlySet<string>,
  mattesIds?: ReadonlySet<string>,
): boolean {
  if (leitartikelIds.has(post.id)) return true
  if (/-leitartikel(-\d+)?$/i.test(post.slug)) return true
  if (/\(leitartikel\)\s*$/i.test(post.title)) return true

  // Exclude Leitartikel-Mattes posts from the structural fallback so they aren't
  // falsely flagged as standard Leitartikel too.
  if (isLeitartikelMattesPost(post, mattesIds ?? new Set())) return false

  // Structural fallback for AI posts: Leitartikel have >= 2 H2 sections and no "Synthszr Take" marker
  if (post.source === 'ai' && post.content) {
    let h2Count = 0
    let hasSynthszrTake = false
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return
      const n = node as { type?: string; attrs?: { level?: number }; text?: string; content?: unknown[] }
      if (n.type === 'heading' && n.attrs?.level === 2) h2Count++
      if (typeof n.text === 'string' && /synthszr\s+take/i.test(n.text)) {
        hasSynthszrTake = true
      }
      if (Array.isArray(n.content)) {
        for (const child of n.content) walk(child)
      }
    }
    walk(post.content)
    if (h2Count >= 2 && !hasSynthszrTake) return true
  }

  return false
}

export interface ArticleThumbnailItem {
  id: string
  article_index: number
  generation_status: string
  image_url?: string
  source_text?: string
  generation_model?: string
  error_message?: string | null
}

export const AI_MODEL_LABELS: Record<string, { label: string; color: string }> = {
  // Short names (legacy)
  'claude-opus-4': { label: 'Claude Opus 4', color: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' },
  'claude-sonnet-4': { label: 'Claude Sonnet 4', color: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200' },
  'gemini-2.5-pro': { label: 'Gemini 2.5 Pro', color: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200' },
  'gemini-2.0-flash': { label: 'Gemini 2.0 Flash', color: 'bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-200' },
  'gemini-4-carbon': { label: 'Gemini 4 Carbon', color: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200' },
  'gemini-4-neon': { label: 'Gemini 4 Neon', color: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200' },
  'gemini-helium': { label: 'Gemini Helium', color: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200' },
  'gpt-5.2': { label: 'GPT-5.2', color: 'bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-200' },
  'gpt-5.2-mini': { label: 'GPT-5.2 Mini', color: 'bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300' },
  // Full provider IDs (from settings)
  'claude-opus-4-20250514': { label: 'Claude Opus 4', color: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' },
  'claude-sonnet-4-20250514': { label: 'Claude Sonnet 4', color: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200' },
  'claude-haiku-4-5-20251001': { label: 'Claude Haiku 4.5', color: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-200' },
  // Variant IDs (from external tools)
  'claude-opus-4-6': { label: 'Claude Opus 4.6', color: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' },
  'claude-sonnet-4-6': { label: 'Claude Sonnet 4.6', color: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200' },
}

/** Resolve ai_model string to a badge label via exact or prefix match */
export function getModelBadge(aiModel: string): { label: string; color: string } {
  if (AI_MODEL_LABELS[aiModel]) return AI_MODEL_LABELS[aiModel]
  for (const [key, value] of Object.entries(AI_MODEL_LABELS)) {
    if (aiModel.startsWith(key) || key.startsWith(aiModel)) return value
  }
  if (aiModel.startsWith('claude')) return { label: aiModel, color: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' }
  if (aiModel.startsWith('gpt')) return { label: aiModel, color: 'bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-200' }
  if (aiModel.startsWith('gemini')) return { label: aiModel, color: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200' }
  return { label: aiModel, color: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' }
}

export const CATEGORIES = ['AI & Tech', 'Marketing', 'Design', 'Business', 'Code', 'Synthese', 'general']

// Extract plain text from TipTap JSON for preview
export function extractTextPreview(content: Record<string, unknown>, maxLength = 200): string {
  const extractText = (node: Record<string, unknown>): string => {
    if (node.text) return node.text as string
    if (node.content && Array.isArray(node.content)) {
      return node.content.map(extractText).join(' ')
    }
    return ''
  }
  const text = extractText(content).replace(/\s+/g, ' ').trim()
  return text.length > maxLength ? text.slice(0, maxLength) + '...' : text
}

// Generate slug from title
export function generateSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80)
}

// Count words in TipTap content
export function countWords(content: Record<string, unknown>): number {
  const text = extractTextPreview(content, 100000)
  return text.split(/\s+/).filter(Boolean).length
}
