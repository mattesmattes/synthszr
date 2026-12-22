import { NextRequest, NextResponse } from 'next/server'
import { isAdminRequest } from '@/lib/auth/session'
import { verifyCronAuth } from '@/lib/security/cron-auth'
import { safeFetch } from '@/lib/security/ssrf'
import { createAdminClient } from '@/lib/supabase/admin'
import { hitsToPages, type ExaHit } from '@/lib/webcrawl/exa'
import { loadExaRadarConfig, saveExaRadarConfig } from '@/lib/webcrawl/sources'
import { triageWebcrawlBatch } from '@/lib/webcrawl/triage'
import { ingestTriagedArticles } from '@/lib/webcrawl/ingest'
import type { ExaRadarConfig } from '@/lib/webcrawl/types'

export const runtime = 'nodejs'
export const maxDuration = 120

export async function GET(request: NextRequest) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }
  const supabase = createAdminClient()
  const config = await loadExaRadarConfig(supabase)
  return NextResponse.json({
    config,
    configured: Boolean(process.env.EXA_API_KEY),
    webhookConfigured: Boolean(
      process.env.EXA_MONITOR_WEBHOOK_SECRETS?.trim() || process.env.EXA_WEBHOOK_SECRET?.trim(),
    ),
    webhookUrl: '/api/webhook/exa',
  })
}

export async function PUT(request: NextRequest) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }
  const body = (await request.json().catch(() => ({}))) as Partial<ExaRadarConfig>
  const supabase = createAdminClient()
  const current = await loadExaRadarConfig(supabase)
  const existingById = new Map(current.queries.map((q) => [q.id, q]))

  const queries = Array.isArray(body.queries)
    ? body.queries
        .filter((q) => q && typeof q.query === 'string' && q.query.trim())
        .map((q, idx) => {
          const id = typeof q.id === 'string' && q.id.trim() ? q.id.trim() : `exa-${idx + 1}`
          const existing = existingById.get(id)
          const monitorId =
            q.monitorId === undefined
              ? existing?.monitorId ?? null
              : typeof q.monitorId === 'string' && q.monitorId.trim()
                ? q.monitorId.trim()
                : null
          return {
            id,
            label: typeof q.label === 'string' && q.label.trim() ? q.label.trim() : q.query.trim().slice(0, 48),
            query: q.query.trim(),
            enabled: q.enabled !== false,
            ...(monitorId !== null ? { monitorId } : {}),
          }
        })
    : current.queries

  const next: ExaRadarConfig = {
    ...current,
    enabled: typeof body.enabled === 'boolean' ? body.enabled : current.enabled,
    queries,
  }
  await saveExaRadarConfig(supabase, next)
  return NextResponse.json({ config: next })
}

export async function POST(request: NextRequest) {
  const authorized = (await isAdminRequest(request)) || verifyCronAuth(request).authorized
  if (!authorized) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    dryRun?: boolean
  }
  const dryRun = body.dryRun === true
  const supabase = createAdminClient()

  // Active search across enabled queries in ExaRadarConfig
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
