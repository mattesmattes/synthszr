/**
 * WebCrawl v2 Watchlist Runner (stateless, time-budgeted, concurrency = 3).
 *
 * Handles Stage 1 (RSS/Sitemap/HTML + Readability/Jina/markdown.new) and
 * Stage 2 (Firecrawl /map & /scrape when FIRECRAWL_API_KEY is configured).
 * Stage 3 (`browser_agent`) sources are reported as `skipped_local_worker`
 * because they run on the Mac Playwright + Computer-Use worker script.
 */

import { createAdminClient } from '@/lib/supabase/admin'
import { normalizeArticleUrl } from '@/lib/techmeme/feed'
import { backfillMissingEmbeddings } from '@/lib/embeddings/backfill'
import {
  loadWebcrawlSources,
  saveLastWebcrawlRun,
  updateSourceRunStats,
} from '@/lib/webcrawl/sources'
import { discoverCandidatesForSource } from '@/lib/webcrawl/discovery'
import { extractWebcrawlPage } from '@/lib/webcrawl/extractor'
import { triageWebcrawlBatch } from '@/lib/webcrawl/triage'
import { ingestTriagedArticles, loadRecentKnownUrls } from '@/lib/webcrawl/ingest'
import type {
  ExtractedPage,
  WebcrawlRunReport,
  WebcrawlSource,
  WebcrawlSourceRunResult,
} from '@/lib/webcrawl/types'

const DEFAULT_BUDGET_MS = 250_000
const CONCURRENCY = 6

async function processSingleSource(
  supabase: ReturnType<typeof createAdminClient>,
  source: WebcrawlSource,
  knownUrls: Set<string>,
  opts: { dryRun: boolean; maxAgeHours: number; targetDate?: string },
): Promise<WebcrawlSourceRunResult> {
  const start = Date.now()
  const baseResult: WebcrawlSourceRunResult = {
    sourceId: source.id,
    sourceName: source.name,
    tier: source.tier,
    status: 'empty',
    discoveredVia: null,
    candidatesFound: 0,
    newCandidates: 0,
    extracted: 0,
    triagedKept: 0,
    saved: 0,
    queued: 0,
    skippedDuplicate: 0,
    skippedRejected: 0,
    durationMs: 0,
  }

  try {
    const maxItems = Math.max(1, Math.min(10, source.maxItemsPerRun ?? 4))
    const { candidates, discoveredVia } = await discoverCandidatesForSource(source, {
      maxAgeHours: opts.maxAgeHours,
      limit: maxItems * 3,
    })
    baseResult.discoveredVia = discoveredVia
    baseResult.candidatesFound = candidates.length

    const freshCandidates = candidates.filter((c) => !knownUrls.has(normalizeArticleUrl(c.url)))
    baseResult.newCandidates = freshCandidates.length

    if (freshCandidates.length === 0) {
      baseResult.status = 'empty'
      baseResult.durationMs = Date.now() - start
      return baseResult
    }

    const pages: ExtractedPage[] = []
    for (const candidate of freshCandidates.slice(0, maxItems)) {
      const page = await extractWebcrawlPage(candidate, source.tier)
      if (page) pages.push(page)
    }
    baseResult.extracted = pages.length

    if (pages.length === 0) {
      baseResult.status = 'empty'
      baseResult.durationMs = Date.now() - start
      return baseResult
    }

    const triaged = await triageWebcrawlBatch(pages, source, {
      tierUsed: pages[0]?.extractedVia ?? discoveredVia ?? source.tier,
    })
    baseResult.triagedKept = triaged.filter((t) => t.keep).length

    const ingest = await ingestTriagedArticles(supabase, triaged, {
      targetDate: opts.targetDate,
      dryRun: opts.dryRun,
      runEmbeddings: false,
      knownUrls,
    })

    baseResult.saved = ingest.saved
    baseResult.queued = ingest.queued
    baseResult.skippedDuplicate = ingest.skippedDuplicate
    baseResult.skippedRejected = ingest.skippedRejected
    baseResult.status = ingest.errors.length > 0 && ingest.saved === 0 ? 'error' : 'ok'
    if (ingest.errors.length > 0) baseResult.error = ingest.errors.join('; ')
    baseResult.durationMs = Date.now() - start
    return baseResult
  } catch (err) {
    baseResult.status = 'error'
    baseResult.error = err instanceof Error ? err.message : String(err)
    baseResult.durationMs = Date.now() - start
    return baseResult
  }
}

export async function runWebcrawlWatchlist(opts: {
  sourceId?: string
  dryRun?: boolean
  maxAgeHours?: number
  budgetMs?: number
  targetDate?: string
} = {}): Promise<WebcrawlRunReport> {
  const startedAt = new Date().toISOString()
  const startMs = Date.now()
  const dryRun = opts.dryRun === true
  const maxAgeHours = opts.maxAgeHours ?? 72
  const budgetMs = opts.budgetMs ?? DEFAULT_BUDGET_MS

  const supabase = createAdminClient()
  const allSources = await loadWebcrawlSources(supabase)

  const selectedSources = opts.sourceId
    ? allSources.filter((s) => s.id === opts.sourceId)
    : allSources.filter((s) => s.enabled)

  const serverSources: WebcrawlSource[] = []
  const results: WebcrawlSourceRunResult[] = []

  for (const source of selectedSources) {
    if (source.tier === 'browser_agent' && !opts.sourceId) {
      results.push({
        sourceId: source.id,
        sourceName: source.name,
        tier: source.tier,
        status: 'skipped_local_worker',
        discoveredVia: null,
        candidatesFound: 0,
        newCandidates: 0,
        extracted: 0,
        triagedKept: 0,
        saved: 0,
        queued: 0,
        skippedDuplicate: 0,
        skippedRejected: 0,
        durationMs: 0,
      })
    } else if (source.tier === 'browser_agent' && opts.sourceId) {
      // Explicit single-source test of a browser_agent site: report clearly
      results.push({
        sourceId: source.id,
        sourceName: source.name,
        tier: source.tier,
        status: 'skipped_local_worker',
        discoveredVia: null,
        candidatesFound: 0,
        newCandidates: 0,
        extracted: 0,
        triagedKept: 0,
        saved: 0,
        queued: 0,
        skippedDuplicate: 0,
        skippedRejected: 0,
        durationMs: 0,
        error: `Läuft über den lokalen Mac Playwright-Worker: npm run webcrawl:worker -- --source ${source.id}`,
      })
    } else {
      serverSources.push(source)
    }
  }

  const knownUrls = await loadRecentKnownUrls(supabase, 14)

  // Process server sources in bounded concurrency pool respecting budgetMs
  let cursor = 0
  const workers = Array.from({ length: Math.min(CONCURRENCY, serverSources.length) }, async () => {
    while (cursor < serverSources.length) {
      const idx = cursor++
      const source = serverSources[idx]
      if (Date.now() - startMs >= budgetMs) {
        results.push({
          sourceId: source.id,
          sourceName: source.name,
          tier: source.tier,
          status: 'skipped_budget',
          discoveredVia: null,
          candidatesFound: 0,
          newCandidates: 0,
          extracted: 0,
          triagedKept: 0,
          saved: 0,
          queued: 0,
          skippedDuplicate: 0,
          skippedRejected: 0,
          durationMs: 0,
        })
        continue
      }

      const res = await processSingleSource(supabase, source, knownUrls, {
        dryRun,
        maxAgeHours,
        targetDate: opts.targetDate,
      })
      results.push(res)
    }
  })

  await Promise.all(workers)

  const totalSaved = results.reduce((sum, r) => sum + r.saved, 0)
  const totalQueued = results.reduce((sum, r) => sum + r.queued, 0)

  if (!dryRun && totalSaved > 0) {
    try {
      await backfillMissingEmbeddings(40, 0)
    } catch (err) {
      console.warn('[WebCrawl v2] Embedding backfill warning:', err instanceof Error ? err.message : err)
    }
  }

  const report: WebcrawlRunReport = {
    startedAt,
    finishedAt: new Date().toISOString(),
    dryRun,
    totalSources: selectedSources.length,
    sourcesProcessed: results.filter((r) => r.status === 'ok' || r.status === 'empty' || r.status === 'error').length,
    totalCandidates: results.reduce((sum, r) => sum + r.candidatesFound, 0),
    totalExtracted: results.reduce((sum, r) => sum + r.extracted, 0),
    totalKept: results.reduce((sum, r) => sum + r.triagedKept, 0),
    totalSaved,
    totalQueued,
    totalSkippedDuplicate: results.reduce((sum, r) => sum + r.skippedDuplicate, 0),
    totalErrors: results.filter((r) => r.status === 'error').length,
    results,
  }

  if (!dryRun) {
    const statUpdates = results
      .filter((r) => r.status === 'ok' || r.status === 'empty' || r.status === 'error')
      .map((r) => ({
        sourceId: r.sourceId,
        lastCheckedAt: report.finishedAt,
        lastStatus: r.status as 'ok' | 'empty' | 'error',
        lastError: r.error ?? null,
        lastArticlesFound: r.extracted,
        lastArticlesKept: r.saved,
      }))
    await updateSourceRunStats(supabase, statUpdates).catch(() => {})
    if (!opts.sourceId) {
      await saveLastWebcrawlRun(supabase, report)
    }
  }

  return report
}
