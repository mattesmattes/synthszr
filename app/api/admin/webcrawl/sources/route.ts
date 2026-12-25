import { NextRequest, NextResponse } from 'next/server'
import { isAdminRequest } from '@/lib/auth/session'
import { verifyCronAuth } from '@/lib/security/cron-auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { sanitizeUrl } from '@/lib/utils/url-sanitizer'
import { assertPublicUrl, SsrfBlockedError } from '@/lib/security/ssrf'
import {
  loadExaRadarConfig,
  loadLastWebcrawlRun,
  loadWebcrawlSources,
  saveWebcrawlSources,
} from '@/lib/webcrawl/sources'
import type { WebcrawlCategory, WebcrawlSource, WebcrawlTier } from '@/lib/webcrawl/types'

export const runtime = 'nodejs'

const VALID_TIERS: WebcrawlTier[] = ['auto', 'rss_sitemap', 'firecrawl', 'browser_agent']
const VALID_CATEGORIES: WebcrawlCategory[] = ['primary_lab', 'research', 'publication', 'dashboard', 'design']

function slugifyId(name: string): string {
  return name
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48) || `source-${Date.now()}`
}

export async function GET(request: NextRequest) {
  const authorized = (await isAdminRequest(request)) || verifyCronAuth(request).authorized
  if (!authorized) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const supabase = createAdminClient()
  const [sources, lastRun, exaConfig] = await Promise.all([
    loadWebcrawlSources(supabase),
    loadLastWebcrawlRun(supabase),
    loadExaRadarConfig(supabase),
  ])

  return NextResponse.json({
    sources,
    lastRun,
    exaConfig,
    capabilities: {
      firecrawl: Boolean(process.env.FIRECRAWL_API_KEY),
      jina: true,
      jinaKey: Boolean(process.env.JINA_API_KEY),
      exa: Boolean(process.env.EXA_API_KEY),
      anthropic: Boolean(process.env.ANTHROPIC_API_KEY),
    },
  })
}

export async function POST(request: NextRequest) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const body = (await request.json().catch(() => ({}))) as Partial<WebcrawlSource>
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const url = typeof body.url === 'string' ? sanitizeUrl(body.url.trim()) : null
  if (!name || !url) {
    return NextResponse.json({ error: 'Gültiger Name und http(s)-URL erforderlich' }, { status: 400 })
  }

  const feedUrl = typeof body.feedUrl === 'string' && body.feedUrl.trim() ? sanitizeUrl(body.feedUrl.trim()) : null
  const sitemapUrl = typeof body.sitemapUrl === 'string' && body.sitemapUrl.trim() ? sanitizeUrl(body.sitemapUrl.trim()) : null
  try {
    await assertPublicUrl(url)
    if (feedUrl) await assertPublicUrl(feedUrl)
    if (sitemapUrl) await assertPublicUrl(sitemapUrl)
  } catch (err) {
    const msg = err instanceof SsrfBlockedError ? 'Blockierte URL (nur öffentliche http(s)-Ziele erlaubt)' : 'Ungültige URL'
    return NextResponse.json({ error: msg }, { status: 400 })
  }
  const tier: WebcrawlTier = VALID_TIERS.includes(body.tier as WebcrawlTier) ? (body.tier as WebcrawlTier) : 'auto'
  const category: WebcrawlCategory = VALID_CATEGORIES.includes(body.category as WebcrawlCategory)
    ? (body.category as WebcrawlCategory)
    : 'publication'

  const supabase = createAdminClient()
  const sources = await loadWebcrawlSources(supabase)

  let id = typeof body.id === 'string' && body.id.trim() ? slugifyId(body.id) : slugifyId(name)
  const existingIds = new Set(sources.map((s) => s.id))
  if (existingIds.has(id)) {
    let suffix = 2
    while (existingIds.has(`${id}-${suffix}`)) suffix++
    id = `${id}-${suffix}`
  }

  const newSource: WebcrawlSource = {
    id,
    name,
    url,
    feedUrl,
    sitemapUrl,
    category,
    tier,
    enabled: body.enabled !== false,
    topicHint: typeof body.topicHint === 'string' && body.topicHint.trim() ? body.topicHint.trim() : null,
    maxItemsPerRun:
      typeof body.maxItemsPerRun === 'number' && Number.isFinite(body.maxItemsPerRun)
        ? Math.max(1, Math.min(10, Math.round(body.maxItemsPerRun)))
        : 4,
  }

  const next = [...sources, newSource]
  await saveWebcrawlSources(supabase, next)
  return NextResponse.json({ source: newSource, sources: next }, { status: 201 })
}

export async function PATCH(request: NextRequest) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const body = (await request.json().catch(() => ({}))) as Partial<WebcrawlSource> & { id?: string }
  if (!body.id || typeof body.id !== 'string') {
    return NextResponse.json({ error: 'id erforderlich' }, { status: 400 })
  }

  const supabase = createAdminClient()
  const sources = await loadWebcrawlSources(supabase)
  const idx = sources.findIndex((s) => s.id === body.id)
  if (idx === -1) {
    return NextResponse.json({ error: 'Quelle nicht gefunden' }, { status: 404 })
  }

  const current = sources[idx]
  const nextUrl = typeof body.url === 'string' ? sanitizeUrl(body.url.trim()) : current.url
  if (!nextUrl) {
    return NextResponse.json({ error: 'Ungültige URL' }, { status: 400 })
  }

  const nextFeedUrl =
    body.feedUrl === null || body.feedUrl === ''
      ? null
      : typeof body.feedUrl === 'string'
        ? sanitizeUrl(body.feedUrl.trim())
        : current.feedUrl
  const nextSitemapUrl =
    body.sitemapUrl === null || body.sitemapUrl === ''
      ? null
      : typeof body.sitemapUrl === 'string'
        ? sanitizeUrl(body.sitemapUrl.trim())
        : current.sitemapUrl

  try {
    if (typeof body.url === 'string') await assertPublicUrl(nextUrl)
    if (typeof body.feedUrl === 'string' && nextFeedUrl) await assertPublicUrl(nextFeedUrl)
    if (typeof body.sitemapUrl === 'string' && nextSitemapUrl) await assertPublicUrl(nextSitemapUrl)
  } catch (err) {
    const msg = err instanceof SsrfBlockedError ? 'Blockierte URL (nur öffentliche http(s)-Ziele erlaubt)' : 'Ungültige URL'
    return NextResponse.json({ error: msg }, { status: 400 })
  }

  const updated: WebcrawlSource = {
    ...current,
    name: typeof body.name === 'string' && body.name.trim() ? body.name.trim() : current.name,
    url: nextUrl,
    feedUrl: nextFeedUrl,
    sitemapUrl: nextSitemapUrl,
    category: VALID_CATEGORIES.includes(body.category as WebcrawlCategory)
      ? (body.category as WebcrawlCategory)
      : current.category,
    tier: VALID_TIERS.includes(body.tier as WebcrawlTier) ? (body.tier as WebcrawlTier) : current.tier,
    enabled: typeof body.enabled === 'boolean' ? body.enabled : current.enabled,
    topicHint:
      body.topicHint === null || body.topicHint === ''
        ? null
        : typeof body.topicHint === 'string'
          ? body.topicHint.trim()
          : current.topicHint,
    maxItemsPerRun:
      typeof body.maxItemsPerRun === 'number' && Number.isFinite(body.maxItemsPerRun)
        ? Math.max(1, Math.min(10, Math.round(body.maxItemsPerRun)))
        : current.maxItemsPerRun,
  }

  const next = [...sources]
  next[idx] = updated
  await saveWebcrawlSources(supabase, next)
  return NextResponse.json({ source: updated, sources: next })
}

export async function DELETE(request: NextRequest) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const id = searchParams.get('id')
  if (!id) {
    return NextResponse.json({ error: 'id erforderlich' }, { status: 400 })
  }

  const supabase = createAdminClient()
  const sources = await loadWebcrawlSources(supabase)
  const next = sources.filter((s) => s.id !== id)
  if (next.length === sources.length) {
    return NextResponse.json({ error: 'Quelle nicht gefunden' }, { status: 404 })
  }

  await saveWebcrawlSources(supabase, next)
  return NextResponse.json({ ok: true, sources: next })
}
