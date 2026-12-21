import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { isAdminRequest } from '@/lib/auth/session'
import { verifyCronAuth } from '@/lib/security/cron-auth'
import { safeFetch } from '@/lib/security/ssrf'
import { createAdminClient } from '@/lib/supabase/admin'
import { sanitizeUrl } from '@/lib/utils/url-sanitizer'
import { loadExaRadarConfig, saveExaRadarConfig } from '@/lib/webcrawl/sources'
import { triageWebcrawlBatch } from '@/lib/webcrawl/triage'
import { ingestTriagedArticles } from '@/lib/webcrawl/ingest'
import type { ExaRadarConfig, ExtractedPage } from '@/lib/webcrawl/types'

export const runtime = 'nodejs'
export const maxDuration = 120

function verifyWebhookSecret(provided: string | null): boolean {
  const expected = process.env.EXA_WEBHOOK_SECRET
  if (!provided || !expected) return false
  const a = Buffer.from(provided, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  try {
    return timingSafeEqual(a, b)
  } catch {
    return false
  }
}

export async function GET(request: NextRequest) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }
  const supabase = createAdminClient()
  const config = await loadExaRadarConfig(supabase)
  return NextResponse.json({
    config,
    configured: Boolean(process.env.EXA_API_KEY),
    webhookConfigured: Boolean(process.env.EXA_WEBHOOK_SECRET),
  })
}

export async function PUT(request: NextRequest) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }
  const body = (await request.json().catch(() => ({}))) as Partial<ExaRadarConfig>
  const supabase = createAdminClient()
  const current = await loadExaRadarConfig(supabase)

  const queries = Array.isArray(body.queries)
    ? body.queries
        .filter((q) => q && typeof q.query === 'string' && q.query.trim())
        .map((q, idx) => ({
          id: typeof q.id === 'string' && q.id.trim() ? q.id.trim() : `exa-${idx + 1}`,
          label: typeof q.label === 'string' && q.label.trim() ? q.label.trim() : q.query.trim().slice(0, 48),
          query: q.query.trim(),
          enabled: q.enabled !== false,
        }))
    : current.queries

  const next: ExaRadarConfig = {
    ...current,
    enabled: typeof body.enabled === 'boolean' ? body.enabled : current.enabled,
    queries,
  }
  await saveExaRadarConfig(supabase, next)
  return NextResponse.json({ config: next })
}

interface ExaHit {
  url?: string
  title?: string
  text?: string
  publishedDate?: string
  highlights?: string[]
}

function hitsToPages(hits: ExaHit[]): ExtractedPage[] {
  const out: ExtractedPage[] = []
  for (const hit of hits) {
    const url = typeof hit.url === 'string' ? sanitizeUrl(hit.url.trim()) : null
    if (!url) continue
    const content = [
      ...(Array.isArray(hit.highlights) ? hit.highlights : []),
      typeof hit.text === 'string' ? hit.text : '',
    ]
      .join('\n\n')
      .trim()
    if (content.length < 150) continue
    out.push({
      url,
      title: hit.title?.trim() || url,
      content: content.slice(0, 30_000),
      publishedAt: hit.publishedDate ?? null,
      extractedVia: 'readability',
    })
  }
  return out
}

export async function POST(request: NextRequest) {
  const webhookOk = verifyWebhookSecret(request.headers.get('x-exa-webhook-secret'))
  const authorized = webhookOk || (await isAdminRequest(request)) || verifyCronAuth(request).authorized
  if (!authorized) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    results?: ExaHit[]
    dryRun?: boolean
  }
  const dryRun = body.dryRun === true
  const supabase = createAdminClient()

  // Mode 1: Webhook push with pre-fetched results
  if (Array.isArray(body.results)) {
    const pages = hitsToPages(body.results)
    if (pages.length === 0) {
      return NextResponse.json({ ok: true, found: 0, saved: 0, queued: 0 })
    }
    const triaged = await triageWebcrawlBatch(
      pages,
      { id: 'exa-webhook', name: 'Exa Semantic Radar', category: 'research' },
      { tierUsed: 'exa' },
    )
    const ingest = await ingestTriagedArticles(supabase, triaged, { dryRun, runEmbeddings: !dryRun })
    return NextResponse.json({ ok: true, found: pages.length, ...ingest })
  }

  // Mode 2: Active search across enabled queries in ExaRadarConfig
  const apiKey = process.env.EXA_API_KEY
  if (!apiKey) {
    return NextResponse.json(
      { error: 'EXA_API_KEY ist nicht konfiguriert. Hinterlege den Key in den Environment Variables (optionaler Phase-2-Kanal).' },
      { status: 400 },
    )
  }

  const config = await loadExaRadarConfig(supabase)
  const activeQueries = config.queries.filter((q) => q.enabled)
  if (activeQueries.length === 0) {
    return NextResponse.json({ ok: true, found: 0, saved: 0, queued: 0, message: 'Keine aktiven Exa-Queries.' })
  }

  const startPublishedDate = new Date(Date.now() - 48 * 3600 * 1000).toISOString()
  let totalFound = 0
  let totalSaved = 0
  let totalQueued = 0
  let totalSkippedDuplicate = 0
  const errors: string[] = []

  for (const q of activeQueries) {
    try {
      const res = await safeFetch('https://api.exa.ai/search', {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query: q.query,
          type: 'neural',
          useAutoprompt: true,
          numResults: 5,
          startPublishedDate,
          contents: { text: { maxCharacters: 4000 }, highlights: true },
        }),
        timeoutMs: 20_000,
      })

      if (!res.ok) {
        errors.push(`${q.label}: HTTP ${res.status}`)
        continue
      }

      const data = (await res.json()) as { results?: ExaHit[] }
      const pages = hitsToPages(Array.isArray(data.results) ? data.results : [])
      totalFound += pages.length
      if (pages.length === 0) continue

      const triaged = await triageWebcrawlBatch(
        pages,
        { id: `exa-${q.id}`, name: `Exa Radar: ${q.label}`, category: 'research', topicHint: q.query },
        { tierUsed: 'exa' },
      )
      const ingest = await ingestTriagedArticles(supabase, triaged, { dryRun, runEmbeddings: false })
      totalSaved += ingest.saved
      totalQueued += ingest.queued
      totalSkippedDuplicate += ingest.skippedDuplicate
      errors.push(...ingest.errors)
    } catch (err) {
      errors.push(`${q.label}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  if (!dryRun) {
    await saveExaRadarConfig(supabase, {
      ...config,
      lastRunAt: new Date().toISOString(),
      lastKeptCount: totalSaved,
    }).catch(() => {})
  }

  return NextResponse.json({
    ok: errors.length === 0 || totalSaved > 0,
    found: totalFound,
    saved: totalSaved,
    queued: totalQueued,
    skippedDuplicate: totalSkippedDuplicate,
    errors,
  })
}
