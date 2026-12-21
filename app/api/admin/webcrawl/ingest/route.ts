import { NextRequest, NextResponse } from 'next/server'
import { isAdminRequest } from '@/lib/auth/session'
import { verifyCronAuth } from '@/lib/security/cron-auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { sanitizeUrl } from '@/lib/utils/url-sanitizer'
import { triageWebcrawlBatch } from '@/lib/webcrawl/triage'
import { ingestTriagedArticles } from '@/lib/webcrawl/ingest'
import { updateSourceRunStats } from '@/lib/webcrawl/sources'
import type { ExtractedPage, TriagedArticle, WebcrawlCategory } from '@/lib/webcrawl/types'

export const runtime = 'nodejs'
export const maxDuration = 120

interface IngestBody {
  sourceId?: string
  sourceName?: string
  category?: WebcrawlCategory
  tierUsed?: string
  topicHint?: string | null
  skipTriage?: boolean
  dryRun?: boolean
  items?: Array<{
    url?: string
    title?: string
    content?: string
    publishedAt?: string | null
    summary?: string
    keyFacts?: string[]
    relevanceScore?: number
    language?: string
  }>
}

/**
 * POST /api/admin/webcrawl/ingest
 * Accepts extracted items from the local Mac Playwright + Computer-Use worker
 * (Stage 3) and runs them through Triage + Dedup + daily_repo / news_queue.
 */
export async function POST(request: NextRequest) {
  const authorized = (await isAdminRequest(request)) || verifyCronAuth(request).authorized
  if (!authorized) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const body = (await request.json().catch(() => ({}))) as IngestBody
    const sourceName = typeof body.sourceName === 'string' ? body.sourceName.trim() : ''
    if (!sourceName || !Array.isArray(body.items) || body.items.length === 0) {
      return NextResponse.json({ error: 'sourceName und non-empty items erforderlich' }, { status: 400 })
    }

    const sourceId = typeof body.sourceId === 'string' && body.sourceId.trim()
      ? body.sourceId.trim()
      : 'browser-agent'
    const category: WebcrawlCategory = body.category ?? 'dashboard'
    const tierUsed = typeof body.tierUsed === 'string' && body.tierUsed.trim()
      ? body.tierUsed.trim()
      : 'browser_agent'
    const dryRun = body.dryRun === true

    const validItems = body.items
      .map((item) => {
        const url = typeof item.url === 'string' ? sanitizeUrl(item.url.trim()) : null
        const title = typeof item.title === 'string' ? item.title.trim() : ''
        const content = typeof item.content === 'string' ? item.content.trim() : ''
        if (!url || !title || content.length < 100) return null
        return { ...item, url, title, content }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)

    if (validItems.length === 0) {
      return NextResponse.json({ error: 'Keine gültigen Items (url, title, content >= 100 Zeichen)' }, { status: 400 })
    }

    const supabase = createAdminClient()
    let triaged: TriagedArticle[]

    if (body.skipTriage === true && validItems.every((i) => typeof i.relevanceScore === 'number')) {
      triaged = validItems.map((item) => ({
        url: item.url,
        title: item.title,
        summary: item.summary?.trim() || item.content.slice(0, 280),
        keyFacts: Array.isArray(item.keyFacts) ? item.keyFacts.slice(0, 4) : [],
        content: item.content,
        publishedAt: item.publishedAt ?? null,
        relevanceScore: Math.max(0, Math.min(10, item.relevanceScore ?? 7)),
        keep: (item.relevanceScore ?? 7) >= 6,
        reason: 'browser_agent_pre_scored',
        language: item.language || 'en',
        sourceId,
        sourceName,
        category,
        tierUsed,
      }))
    } else {
      const pages: ExtractedPage[] = validItems.map((item) => ({
        url: item.url,
        title: item.title,
        content: item.content,
        publishedAt: item.publishedAt ?? null,
        extractedVia: 'browser_agent',
      }))
      triaged = await triageWebcrawlBatch(
        pages,
        { id: sourceId, name: sourceName, category, topicHint: body.topicHint ?? null },
        { tierUsed },
      )
    }

    const ingest = await ingestTriagedArticles(supabase, triaged, {
      dryRun,
      runEmbeddings: !dryRun,
    })

    if (!dryRun && body.sourceId) {
      await updateSourceRunStats(supabase, [
        {
          sourceId,
          lastCheckedAt: new Date().toISOString(),
          lastStatus: ingest.errors.length > 0 && ingest.saved === 0 ? 'error' : ingest.saved > 0 ? 'ok' : 'empty',
          lastError: ingest.errors.length > 0 ? ingest.errors.join('; ') : null,
          lastArticlesFound: validItems.length,
          lastArticlesKept: ingest.saved,
        },
      ]).catch(() => {})
    }

    return NextResponse.json({
      ok: true,
      received: validItems.length,
      triagedKept: triaged.filter((t) => t.keep).length,
      ...ingest,
      items: dryRun ? triaged : undefined,
    })
  } catch (err) {
    console.error('[WebCrawl Ingest] Error:', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Ingest fehlgeschlagen' },
      { status: 500 },
    )
  }
}
