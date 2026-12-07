import type { BundleType } from '@/lib/i18n/bundle-labels'

export const BULK_BUNDLE_PILLS: Array<{ tag: BundleType; label: string; cls: string }> = [
  { tag: 'cover_story', label: 'Cover Story', cls: 'bg-violet-400 hover:bg-violet-300 text-black border-violet-500' },
  { tag: 'topic', label: 'Thema des Tages', cls: 'bg-lime-400 hover:bg-lime-300 text-black border-lime-500' },
  { tag: 'deep_dive', label: 'Deep Dive', cls: 'bg-rose-400 hover:bg-rose-300 text-black border-rose-500' },
  { tag: 'long_read', label: 'Long Read', cls: 'bg-orange-400 hover:bg-orange-300 text-black border-orange-500' },
  { tag: 'recap', label: 'Nachlese', cls: 'bg-cyan-400 hover:bg-cyan-300 text-black border-cyan-500' },
]

export interface QueueStats {
  pending: number
  selected: number
  used: number
  expired: number
  skipped: number
  total: number
}

export interface SourceDistribution {
  source_identifier: string
  source_display_name: string | null
  item_count: number
  pending_count: number
  selected_count: number
  used_count: number
  percentage_of_total: number
}

export interface QueueItem {
  id: string
  title: string
  excerpt: string | null
  content: string | null
  content_length?: number | null
  source_identifier: string
  source_display_name: string | null
  source_url: string | null
  daily_repo_id: string | null
  daily_repo: { source_type: string } | null
  metadata?: Record<string, unknown> | null
  synthesis_score: number
  relevance_score: number
  uniqueness_score: number
  total_score: number
  status: string
  queued_at: string
  expires_at: string
  email_received_at: string | null
  skip_reason: string | null
  via_ranking?: boolean
  bundle_type?: BundleType | null
}

export interface FilterTag {
  id: string
  label: string
  color: string
  sort_order: number
}

export interface EmbeddingStatus {
  total: number
  withEmbeddings: number
  missingEmbeddings: number
  percentComplete: number
}

export interface BackfillResult {
  success: boolean
  message: string
  processed?: number
  remaining?: number
}

/**
 * Herkunft eines Eintrags — Grundlage für das Badge in der Zeile UND für den
 * Tag-Filter darüber.
 *
 * Reihenfolge wie bisher: Manuell schlägt alles andere — die Absicht des
 * Bedienenden steht über der automatischen Einordnung.
 */
export function herkunftOf(item: QueueItem): { label: string; cls: string } | null {
  const meta = item.metadata as { manual?: boolean; techmeme?: boolean } | null | undefined
  if (meta?.manual === true) {
    return { label: 'Manual', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300' }
  }
  if (meta?.techmeme === true) {
    return { label: 'Techmeme', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400' }
  }
  const st = item.daily_repo?.source_type
  if (!st) return null
  if (st === 'webcrawl') {
    return { label: 'Web', cls: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400' }
  }
  if (st === 'article') {
    return { label: 'Art', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400' }
  }
  if (st === 'newsletter') {
    return { label: 'NL', cls: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400' }
  }
  return { label: st.slice(0, 3).toUpperCase(), cls: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400' }
}

export interface BalancedSelection {
  id: string
  title: string
  source_identifier: string
  source_display_name: string | null
  total_score: number
  selection_rank: number
}

export interface SynthesisCandidateItem {
  id: string
  source_item_id: string
  title: string
  source_email: string | null
  source_url: string | null
  newsletter_date: string | null
  originality_score: number
  relevance_score: number
  synthesis_type: string
  reasoning: string | null
  digest_id: string
  created_at: string
}

export const PAGE_SIZE = 100

export const truncateTitle = (title: string, maxLength: number = 130) =>
  title.length > maxLength ? title.slice(0, maxLength) + '...' : title
