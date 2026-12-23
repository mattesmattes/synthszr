/**
 * WebCrawl v2 Deduplication, `daily_repo` Storage, and `news_queue` Insertion.
 *
 * Uses paginated `.range()` queries to avoid PostgREST's silent 1000-row cap
 * when checking recent URLs in `daily_repo` and `news_queue`.
 */

import type { createAdminClient } from '@/lib/supabase/admin'
import { normalizeArticleUrl } from '@/lib/techmeme/feed'
import { addToQueue } from '@/lib/news-queue/service'
import { backfillMissingEmbeddings } from '@/lib/embeddings/backfill'
import { sanitizeUrl } from '@/lib/utils/url-sanitizer'
import type { TriagedArticle } from '@/lib/webcrawl/types'

type AdminClient = ReturnType<typeof createAdminClient>

export interface IngestResult {
  saved: number
  queued: number
  skippedDuplicate: number
  skippedRejected: number
  errors: string[]
}

/** Maps a 0..10 triage relevance score onto the 0..10 scale expected by `news_queue`. */
export function toQueueScore(relevanceScore: number): number {
  if (!Number.isFinite(relevanceScore)) return 0
  return Math.max(0, Math.min(10, Math.round(relevanceScore * 10) / 10))
}

function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Loads normalized URLs seen in `daily_repo` and `news_queue` over the past N days. */
export async function loadRecentKnownUrls(
  supabase: AdminClient,
  days = 14,
): Promise<Set<string>> {
  const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString()
  const PAGE = 1000
  const known = new Set<string>()

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('daily_repo')
      .select('source_url')
      .not('source_url', 'is', null)
      .gte('collected_at', sinceIso)
      .range(from, from + PAGE - 1)
    if (error) {
      console.warn('[WebCrawl v2] Dedup read daily_repo failed:', error.message)
      break
    }
    const rows = (data ?? []) as Array<{ source_url: string | null }>
    for (const r of rows) {
      if (r.source_url) known.add(normalizeArticleUrl(r.source_url))
    }
    if (rows.length < PAGE) break
  }

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('news_queue')
      .select('source_url')
      .not('source_url', 'is', null)
      .gte('queued_at', sinceIso)
      .range(from, from + PAGE - 1)
    if (error) {
      console.warn('[WebCrawl v2] Dedup read news_queue failed:', error.message)
      break
    }
    const rows = (data ?? []) as Array<{ source_url: string | null }>
    for (const r of rows) {
      if (r.source_url) known.add(normalizeArticleUrl(r.source_url))
    }
    if (rows.length < PAGE) break
  }

  return known
}

async function loadRecentWebcrawlTitles(
  supabase: AdminClient,
  days = 7,
): Promise<Set<string>> {
  const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString()
  const titles = new Set<string>()
  const { data } = await supabase
    .from('daily_repo')
    .select('title')
    .eq('source_type', 'webcrawl')
    .gte('collected_at', sinceIso)
    .range(0, 999)

  for (const row of (data ?? []) as Array<{ title: string | null }>) {
    if (row.title) titles.add(normalizeTitle(row.title))
  }
  return titles
}

function formatStoredContent(article: TriagedArticle): string {
  const sections: string[] = []
  if (article.summary) sections.push(article.summary)
  if (article.keyFacts.length > 0) {
    sections.push(article.keyFacts.map((f) => `• ${f}`).join('\n'))
  }
  sections.push(article.content)
  return sections.join('\n\n').trim()
}

export async function ingestTriagedArticles(
  supabase: AdminClient,
  articles: TriagedArticle[],
  opts: {
    targetDate?: string
    dryRun?: boolean
    runEmbeddings?: boolean
    knownUrls?: Set<string>
  } = {},
): Promise<IngestResult> {
  const result: IngestResult = {
    saved: 0,
    queued: 0,
    skippedDuplicate: 0,
    skippedRejected: 0,
    errors: [],
  }

  if (articles.length === 0) return result

  const accepted = articles.filter((a) => a.keep)
  result.skippedRejected = articles.length - accepted.length
  if (accepted.length === 0) return result

  const knownUrls = opts.knownUrls ?? (await loadRecentKnownUrls(supabase, 14))
  const knownTitles = await loadRecentWebcrawlTitles(supabase, 7)
  const targetDate = opts.targetDate ?? new Date().toISOString().slice(0, 10)
  const receivedAt = new Date().toISOString()

  for (const article of accepted) {
    const safeUrl = sanitizeUrl(article.url)
    if (!safeUrl) {
      result.skippedRejected++
      continue
    }

    const normUrl = normalizeArticleUrl(safeUrl)
    const normTitle = normalizeTitle(article.title)
    if (knownUrls.has(normUrl) || (normTitle && knownTitles.has(normTitle))) {
      result.skippedDuplicate++
      continue
    }

    if (opts.dryRun) {
      result.saved++
      result.queued++
      knownUrls.add(normUrl)
      if (normTitle) knownTitles.add(normTitle)
      continue
    }

    const storedContent = formatStoredContent(article)

    const { data: inserted, error: insertErr } = await supabase
      .from('daily_repo')
      .insert({
        source_type: 'webcrawl',
        source_url: safeUrl,
        source_email: article.sourceName,
        title: article.title,
        content: storedContent,
        newsletter_date: targetDate,
        email_received_at: article.publishedAt ?? receivedAt,
        source_language: article.language || 'en',
      })
      .select('id')
      .single()

    if (insertErr || !inserted?.id) {
      result.errors.push(`daily_repo insert (${article.sourceName}): ${insertErr?.message || 'unknown error'}`)
      continue
    }

    knownUrls.add(normUrl)
    if (normTitle) knownTitles.add(normTitle)
    result.saved++

    // news_queue expects scores on the 0..10 scale (matching synthesis & Techmeme)
    const queueScore = toQueueScore(article.relevanceScore)
    const queueOutcome = await addToQueue([
      {
        dailyRepoId: inserted.id,
        title: article.title,
        excerpt: (article.summary || storedContent).slice(0, 400),
        content: storedContent,
        sourceEmail: null,
        sourceUrl: safeUrl,
        sourceDisplayName: article.sourceName,
        status: 'pending',
        synthesisScore: queueScore,
        relevanceScore: queueScore,
        uniquenessScore: queueScore,
        contentLength: storedContent.length,
        emailReceivedAt: article.publishedAt ?? receivedAt,
        expiresInHours: 36,
        metadata: {
          origin: 'webcrawl_v2',
          webcrawl_source_id: article.sourceId,
          category: article.category,
          tier_used: article.tierUsed,
          triage_score: article.relevanceScore,
          triage_reason: article.reason,
          key_facts: article.keyFacts,
        },
      },
    ])

    result.queued += queueOutcome.added
    if (queueOutcome.errors.length > 0) {
      result.errors.push(...queueOutcome.errors)
    }
  }

  if (!opts.dryRun && opts.runEmbeddings && result.saved > 0) {
    try {
      await backfillMissingEmbeddings(30, 0)
    } catch (err) {
      console.warn('[WebCrawl v2] Embedding backfill warning:', err instanceof Error ? err.message : err)
    }
  }

  return result
}
