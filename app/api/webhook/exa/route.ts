import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  buildExaEventDedupKey,
  EXA_PROCESSED_EVENTS_KEY,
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
const MAX_PROCESSED_EVENTS = 200

type AdminClient = ReturnType<typeof createAdminClient>

async function loadProcessedEventIds(supabase: AdminClient): Promise<string[]> {
  const { data } = await supabase
    .from('settings')
    .select('value')
    .eq('key', EXA_PROCESSED_EVENTS_KEY)
    .maybeSingle()

  if (!Array.isArray(data?.value)) return []
  return data.value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
}

async function saveProcessedEventId(
  supabase: AdminClient,
  existing: string[],
  dedupKey: string,
): Promise<void> {
  const next = [...existing.filter((item) => item !== dedupKey), dedupKey].slice(-MAX_PROCESSED_EVENTS)
  const { error } = await supabase
    .from('settings')
    .upsert({ key: EXA_PROCESSED_EVENTS_KEY, value: next }, { onConflict: 'key' })
  if (error) {
    console.warn('[Exa Webhook] Konnte processed events nicht speichern:', error.message)
  }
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
  const processedIds = dedupKey ? await loadProcessedEventIds(supabase) : []

  if (dedupKey && processedIds.includes(dedupKey)) {
    return NextResponse.json({ ok: true, duplicate: true, eventId: dedupKey })
  }

  const pages = extractExaMonitorPages(event)
  if (pages.length === 0) {
    if (dedupKey) {
      await saveProcessedEventId(supabase, processedIds, dedupKey)
    }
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

    if (dedupKey) {
      await saveProcessedEventId(supabase, processedIds, dedupKey)
    }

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
    console.error('[Exa Webhook] Verarbeitung fehlgeschlagen:', err instanceof Error ? err.message : String(err))
    return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 })
  }
}
