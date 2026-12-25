import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  buildExaEventDedupKey,
  EXA_SIGNATURE_TOLERANCE_SEC,
  extractExaMonitorPages,
  parseExaMonitorEvent,
  parseExaSignatureHeader,
  resolveExaWebhookSecret,
  verifyExaWebhookSignature,
} from '@/lib/webcrawl/exa'
import { ingestTriagedArticles } from '@/lib/webcrawl/ingest'
import { loadExaRadarConfig, saveExaRadarConfig } from '@/lib/webcrawl/sources'
import { triageWebcrawlBatch } from '@/lib/webcrawl/triage'

export const runtime = 'nodejs'
export const maxDuration = 120

const MAX_BODY_BYTES = 2 * 1024 * 1024

type AdminClient = ReturnType<typeof createAdminClient>

function exaEventClaimKey(dedupKey: string): string {
  const digest = createHash('sha256').update(dedupKey).digest('hex').slice(0, 32)
  return `exa_event:${digest}`
}

/**
 * Atomically claims a webhook event ID via primary-key INSERT into `settings`.
 * Eliminates the read-modify-write replay race across concurrent deliveries.
 */
async function claimExaEvent(
  supabase: AdminClient,
  dedupKey: string,
): Promise<'claimed' | 'duplicate' | 'error'> {
  const key = exaEventClaimKey(dedupKey)
  const { error } = await supabase
    .from('settings')
    .insert({ key, value: { eventId: dedupKey, claimedAt: new Date().toISOString() } })
  if (!error) return 'claimed'
  if (error.code === '23505') return 'duplicate'
  console.error('[Exa Webhook] Atomarer Event-Claim fehlgeschlagen:', error.message)
  return 'error'
}

async function releaseExaEventClaim(supabase: AdminClient, dedupKey: string): Promise<void> {
  const key = exaEventClaimKey(dedupKey)
  await supabase.from('settings').delete().eq('key', key)
}

export async function POST(request: NextRequest) {
  const contentLength = Number(request.headers.get('content-length') || '0')
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  }

  const rawBody = await request.text()
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  }

  const signatureHeader = request.headers.get('exa-signature')
  const parsedSig = parseExaSignatureHeader(signatureHeader)
  if (!parsedSig) {
    return NextResponse.json({ error: 'Missing or invalid Exa-Signature header' }, { status: 401 })
  }

  const nowSec = Math.floor(Date.now() / 1000)
  if (Math.abs(nowSec - parsedSig.timestamp) > EXA_SIGNATURE_TOLERANCE_SEC) {
    return NextResponse.json({ error: 'Exa-Signature timestamp out of range' }, { status: 401 })
  }

  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 })
  }

  const monitorId =
    parsedJson &&
    typeof parsedJson === 'object' &&
    'data' in parsedJson &&
    parsedJson.data &&
    typeof parsedJson.data === 'object' &&
    'monitorId' in parsedJson.data &&
    typeof (parsedJson.data as { monitorId?: unknown }).monitorId === 'string'
      ? (parsedJson.data as { monitorId: string }).monitorId.trim() || null
      : null

  const { secret, configured } = resolveExaWebhookSecret(monitorId)
  if (!configured) {
    return NextResponse.json({ error: 'Exa webhook secret is not configured' }, { status: 503 })
  }
  if (!secret) {
    return NextResponse.json({ error: 'Unknown monitorId for Exa webhook' }, { status: 401 })
  }

  const sigCheck = verifyExaWebhookSignature({
    signatureHeader,
    rawBody,
    secret,
    nowSec,
  })
  if (!sigCheck.ok) {
    return NextResponse.json({ error: 'Invalid Exa-Signature' }, { status: 401 })
  }

  const event = parseExaMonitorEvent(parsedJson)
  if (!event) {
    return NextResponse.json({ error: 'Invalid Exa monitor event schema' }, { status: 400 })
  }

  if (event.type !== 'monitor.run.completed' || (event.data.status && event.data.status !== 'completed')) {
    return NextResponse.json({ ok: true, ignored: true, eventType: event.type })
  }

  const supabase = createAdminClient()
  const dedupKey = buildExaEventDedupKey(event)

  if (dedupKey) {
    const claim = await claimExaEvent(supabase, dedupKey)
    if (claim === 'duplicate') {
      return NextResponse.json({ ok: true, duplicate: true, eventId: dedupKey })
    }
    if (claim === 'error') {
      return NextResponse.json({ error: 'Webhook deduplication unavailable' }, { status: 500 })
    }
  }

  const pages = extractExaMonitorPages(event)
  if (pages.length === 0) {
    return NextResponse.json({ ok: true, eventId: dedupKey, monitorId, found: 0, saved: 0, queued: 0 })
  }

  try {
    const config = await loadExaRadarConfig(supabase)
    const matchedQuery = monitorId
      ? config.queries.find((q) => q.monitorId && q.monitorId === monitorId)
      : undefined
    const sourceId = monitorId ? `exa-monitor-${monitorId}` : 'exa-webhook'
    const sourceName = matchedQuery
      ? `Exa Monitor: ${matchedQuery.label}`
      : monitorId
        ? `Exa Monitor (${monitorId})`
        : 'Exa Semantic Radar'

    const triaged = await triageWebcrawlBatch(
      pages,
      {
        id: sourceId,
        name: sourceName,
        category: 'research',
        topicHint: matchedQuery?.query,
      },
      { tierUsed: 'exa' },
    )
    const ingest = await ingestTriagedArticles(supabase, triaged, { runEmbeddings: true })

    await saveExaRadarConfig(supabase, {
      ...config,
      lastRunAt: new Date().toISOString(),
      lastKeptCount: ingest.saved,
    }).catch(() => {})

    return NextResponse.json({
      ok: true,
      eventId: dedupKey,
      monitorId,
      found: pages.length,
      ...ingest,
    })
  } catch (err) {
    if (dedupKey) {
      await releaseExaEventClaim(supabase, dedupKey).catch(() => {})
    }
    console.error('[Exa Webhook] Verarbeitung fehlgeschlagen:', err instanceof Error ? err.message : String(err))
    return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 })
  }
}
