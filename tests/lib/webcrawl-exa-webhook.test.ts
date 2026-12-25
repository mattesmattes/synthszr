import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildExaEventDedupKey,
  computeExaSignature,
  extractExaMonitorPages,
  parseExaMonitorEvent,
  parseExaSignatureHeader,
  resolveExaWebhookSecret,
  verifyExaWebhookSignature,
} from '@/lib/webcrawl/exa'

const mockState = vi.hoisted(() => ({
  claimedKeys: new Map<string, unknown>(),
  savedConfigs: [] as unknown[],
  exaConfig: {
    enabled: true,
    queries: [
      {
        id: 'foundation-models',
        label: 'Foundation Model Releases',
        query: 'new AI foundation model release',
        enabled: true,
        monitorId: 'mon_alpha',
      },
    ],
    lastRunAt: null as string | null,
    lastKeptCount: 0,
  },
  isAdmin: false,
  cronAuthorized: false,
  triageCalls: [] as Array<{ pages: unknown[]; source: unknown; options: unknown }>,
  ingestCalls: [] as Array<{ triaged: unknown[]; options: unknown }>,
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table !== 'settings') {
        throw new Error(`Unexpected table in offline test: ${table}`)
      }
      return {
        select: () => ({
          eq: (_col: string, key: string) => ({
            maybeSingle: async () => ({ data: mockState.claimedKeys.has(key) ? { value: mockState.claimedKeys.get(key) } : null, error: null }),
          }),
        }),
        insert: async (payload: { key: string; value: unknown }) => {
          if (mockState.claimedKeys.has(payload.key)) {
            return { error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
          }
          mockState.claimedKeys.set(payload.key, payload.value)
          return { error: null }
        },
        delete: () => ({
          eq: async (_col: string, key: string) => {
            mockState.claimedKeys.delete(key)
            return { error: null }
          },
        }),
        upsert: async (payload: { key: string; value: unknown }) => {
          mockState.claimedKeys.set(payload.key, payload.value)
          return { error: null }
        },
      }
    },
  }),
}))

vi.mock('@/lib/webcrawl/sources', () => ({
  loadExaRadarConfig: async () => mockState.exaConfig,
  saveExaRadarConfig: async (_supabase: unknown, cfg: unknown) => {
    mockState.savedConfigs.push(cfg)
  },
}))

vi.mock('@/lib/webcrawl/triage', () => ({
  triageWebcrawlBatch: async (pages: unknown[], source: unknown, options: unknown) => {
    mockState.triageCalls.push({ pages, source, options })
    return [
      {
        url: 'https://example.com/ai-release',
        title: 'Synthetic AI Release',
        summary: 'Synthetic summary',
        keyFacts: ['Fact 1'],
        content: 'Synthetic content',
        publishedAt: '2026-12-21T08:00:00Z',
        relevanceScore: 9,
        keep: true,
        reason: 'Relevant',
        language: 'en',
        sourceId: 'exa-monitor-mon_alpha',
        sourceName: 'Exa Monitor: Foundation Model Releases',
        category: 'research',
        tierUsed: 'exa',
      },
    ]
  },
}))

vi.mock('@/lib/webcrawl/ingest', () => ({
  ingestTriagedArticles: async (_supabase: unknown, triaged: unknown[], options: unknown) => {
    mockState.ingestCalls.push({ triaged, options })
    return { saved: 1, queued: 1, skippedDuplicate: 0, skippedRejected: 0, errors: [] }
  },
}))

vi.mock('@/lib/auth/session', () => ({
  isAdminRequest: async () => mockState.isAdmin,
}))

vi.mock('@/lib/security/cron-auth', () => ({
  verifyCronAuth: () => ({ authorized: mockState.cronAuthorized }),
}))

import { POST as webhookPost } from '@/app/api/webhook/exa/route'
import { POST as adminExaPost } from '@/app/api/admin/webcrawl/exa/route'

const SYNTHETIC_SECRET_ALPHA = 'whsec_synthetic_alpha_test_only'
const SYNTHETIC_SECRET_BETA = 'whsec_synthetic_beta_test_only'
const SYNTHETIC_LONG_TEXT =
  'Synthetic research announcement describing a new benchmark evaluation for language models with detailed latency metrics, pricing comparisons, and open safety findings.'

function makeCompletedEvent(overrides?: {
  id?: string
  type?: string
  monitorId?: string
  status?: string
  results?: Array<Record<string, unknown>>
}) {
  return {
    id: overrides?.id ?? 'evt_synthetic_001',
    object: 'event',
    type: overrides?.type ?? 'monitor.run.completed',
    createdAt: '2026-12-21T08:05:00Z',
    data: {
      id: 'run_synthetic_001',
      monitorId: overrides?.monitorId ?? 'mon_alpha',
      status: overrides?.status ?? 'completed',
      type: 'search',
      output: {
        content: 'Synthetic digest',
        results: overrides?.results ?? [
          {
            url: 'https://example.com/ai-release',
            title: 'Synthetic AI Release',
            text: SYNTHETIC_LONG_TEXT,
            publishedDate: '2026-12-21T08:00:00Z',
            highlights: ['Key benchmark gain reported in synthetic evaluation.'],
          },
        ],
        grounding: [],
      },
      failReason: null,
    },
  }
}

function signHeader(secret: string, timestamp: number, rawBody: string): string {
  const sig = computeExaSignature(secret, timestamp, rawBody)
  return `t=${timestamp},v1=${sig}`
}

describe('Exa signature parsing and HMAC verification', () => {
  const nowSec = 1_797_840_000
  const body = JSON.stringify(makeCompletedEvent())

  it('verifies a valid Exa-Signature header', () => {
    const header = signHeader(SYNTHETIC_SECRET_ALPHA, nowSec - 10, body)
    expect(parseExaSignatureHeader(header)).toEqual({
      timestamp: nowSec - 10,
      signatures: [computeExaSignature(SYNTHETIC_SECRET_ALPHA, nowSec - 10, body)],
    })

    const res = verifyExaWebhookSignature({
      signatureHeader: header,
      rawBody: body,
      secret: SYNTHETIC_SECRET_ALPHA,
      nowSec,
    })
    expect(res).toEqual({ ok: true, timestamp: nowSec - 10 })
  })

  it('supports multiple v1 signatures for secret rotation', () => {
    const oldSig = computeExaSignature('whsec_old_synthetic', nowSec, body)
    const activeSig = computeExaSignature(SYNTHETIC_SECRET_ALPHA, nowSec, body)
    const header = `t=${nowSec}, v1=${oldSig}, v1=${activeSig}`

    const res = verifyExaWebhookSignature({
      signatureHeader: header,
      rawBody: body,
      secret: SYNTHETIC_SECRET_ALPHA,
      nowSec,
    })
    expect(res.ok).toBe(true)
  })

  it('rejects tampered raw body, wrong secret, stale/future timestamp, and malformed header', () => {
    const validHeader = signHeader(SYNTHETIC_SECRET_ALPHA, nowSec, body)

    expect(
      verifyExaWebhookSignature({
        signatureHeader: validHeader,
        rawBody: `${body} `,
        secret: SYNTHETIC_SECRET_ALPHA,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'signature_mismatch', timestamp: nowSec })

    expect(
      verifyExaWebhookSignature({
        signatureHeader: validHeader,
        rawBody: body,
        secret: SYNTHETIC_SECRET_BETA,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'signature_mismatch', timestamp: nowSec })

    const staleHeader = signHeader(SYNTHETIC_SECRET_ALPHA, nowSec - 301, body)
    expect(
      verifyExaWebhookSignature({
        signatureHeader: staleHeader,
        rawBody: body,
        secret: SYNTHETIC_SECRET_ALPHA,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'timestamp_out_of_range', timestamp: nowSec - 301 })

    const futureHeader = signHeader(SYNTHETIC_SECRET_ALPHA, nowSec + 301, body)
    expect(
      verifyExaWebhookSignature({
        signatureHeader: futureHeader,
        rawBody: body,
        secret: SYNTHETIC_SECRET_ALPHA,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'timestamp_out_of_range', timestamp: nowSec + 301 })

    expect(parseExaSignatureHeader(null)).toBeNull()
    expect(parseExaSignatureHeader('t=abc,v1=1234')).toBeNull()
    expect(parseExaSignatureHeader(`t=${nowSec},v1=deadbeef`)).toBeNull()
    expect(parseExaSignatureHeader(`t=${nowSec},t=${nowSec + 1},v1=${'a'.repeat(64)}`)).toBeNull()
  })
})

describe('resolveExaWebhookSecret', () => {
  it('resolves per-monitor secret from JSON map and rejects unknown monitorId without fallback', () => {
    const env = {
      EXA_MONITOR_WEBHOOK_SECRETS: JSON.stringify({
        mon_alpha: SYNTHETIC_SECRET_ALPHA,
        mon_beta: SYNTHETIC_SECRET_BETA,
      }),
      EXA_WEBHOOK_SECRET: 'whsec_should_not_fallback',
    }
    expect(resolveExaWebhookSecret('mon_alpha', env)).toEqual({
      secret: SYNTHETIC_SECRET_ALPHA,
      configured: true,
    })
    expect(resolveExaWebhookSecret('mon_unknown', env)).toEqual({
      secret: null,
      configured: true,
    })
    expect(resolveExaWebhookSecret(null, env)).toEqual({
      secret: null,
      configured: true,
    })
    expect(resolveExaWebhookSecret('__proto__', env)).toEqual({
      secret: null,
      configured: true,
    })
  })

  it('uses EXA_WEBHOOK_SECRET fallback only when map is absent and fails closed otherwise', () => {
    expect(resolveExaWebhookSecret('mon_alpha', { EXA_WEBHOOK_SECRET: SYNTHETIC_SECRET_ALPHA })).toEqual({
      secret: SYNTHETIC_SECRET_ALPHA,
      configured: true,
    })
    expect(resolveExaWebhookSecret('mon_alpha', {})).toEqual({
      secret: null,
      configured: false,
    })
    expect(resolveExaWebhookSecret('mon_alpha', { EXA_MONITOR_WEBHOOK_SECRETS: '{bad-json' })).toEqual({
      secret: null,
      configured: false,
    })
  })
})

describe('monitor-event.v1 parsing and extraction', () => {
  it('parses envelope, extracts data.output.results, and computes dedup key', () => {
    const parsed = parseExaMonitorEvent(makeCompletedEvent())
    expect(parsed).not.toBeNull()
    expect(buildExaEventDedupKey(parsed!)).toBe('evt_synthetic_001')

    const pages = extractExaMonitorPages(parsed!)
    expect(pages).toHaveLength(1)
    expect(pages[0].url).toBe('https://example.com/ai-release')
    expect(pages[0].title).toBe('Synthetic AI Release')
    expect(pages[0].content).toContain('Key benchmark gain')
  })

  it('rejects malformed envelopes', () => {
    expect(parseExaMonitorEvent({ results: [] })).toBeNull()
    expect(parseExaMonitorEvent({ id: '', type: 'monitor.run.completed', data: {} })).toBeNull()
  })
})

describe('POST /api/webhook/exa route', () => {
  const originalSecrets = process.env.EXA_MONITOR_WEBHOOK_SECRETS
  const originalFallback = process.env.EXA_WEBHOOK_SECRET

  beforeEach(() => {
    mockState.claimedKeys.clear()
    mockState.savedConfigs = []
    mockState.triageCalls = []
    mockState.ingestCalls = []
    mockState.isAdmin = false
    mockState.cronAuthorized = false
    process.env.EXA_MONITOR_WEBHOOK_SECRETS = JSON.stringify({
      mon_alpha: SYNTHETIC_SECRET_ALPHA,
    })
    delete process.env.EXA_WEBHOOK_SECRET
  })

  afterEach(() => {
    if (originalSecrets === undefined) delete process.env.EXA_MONITOR_WEBHOOK_SECRETS
    else process.env.EXA_MONITOR_WEBHOOK_SECRETS = originalSecrets
    if (originalFallback === undefined) delete process.env.EXA_WEBHOOK_SECRET
    else process.env.EXA_WEBHOOK_SECRET = originalFallback
  })

  function buildReq(rawBody: string, signatureHeader?: string) {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (signatureHeader) headers['exa-signature'] = signatureHeader
    return new NextRequest('https://synthszr.example/api/webhook/exa', {
      method: 'POST',
      headers,
      body: rawBody,
    })
  }

  it('accepts signed monitor.run.completed and deduplicates replay of the same event.id', async () => {
    const rawBody = JSON.stringify(makeCompletedEvent({ id: 'evt_dedup_42' }))
    const ts = Math.floor(Date.now() / 1000)
    const sig = signHeader(SYNTHETIC_SECRET_ALPHA, ts, rawBody)

    const first = await webhookPost(buildReq(rawBody, sig))
    expect(first.status).toBe(200)
    const firstJson = await first.json()
    expect(firstJson).toMatchObject({
      ok: true,
      eventId: 'evt_dedup_42',
      monitorId: 'mon_alpha',
      found: 1,
      saved: 1,
      queued: 1,
    })
    expect(mockState.triageCalls).toHaveLength(1)
    expect(mockState.ingestCalls).toHaveLength(1)
    expect(mockState.triageCalls[0].source).toMatchObject({
      id: 'exa-monitor-mon_alpha',
      name: 'Exa Monitor: Foundation Model Releases',
    })
    expect(mockState.claimedKeys.size).toBe(1)

    const replay = await webhookPost(buildReq(rawBody, sig))
    expect(replay.status).toBe(200)
    expect(await replay.json()).toEqual({
      ok: true,
      duplicate: true,
      eventId: 'evt_dedup_42',
    })
    expect(mockState.triageCalls).toHaveLength(1)
    expect(mockState.ingestCalls).toHaveLength(1)
  })

  it('deduplicates concurrent replay deliveries atomically via PK insert', async () => {
    const rawBody = JSON.stringify(makeCompletedEvent({ id: 'evt_concurrent_99' }))
    const ts = Math.floor(Date.now() / 1000)
    const sig = signHeader(SYNTHETIC_SECRET_ALPHA, ts, rawBody)

    const [a, b] = await Promise.all([
      webhookPost(buildReq(rawBody, sig)),
      webhookPost(buildReq(rawBody, sig)),
    ])
    const results = [await a.json(), await b.json()]
    expect(results.filter((r) => r.duplicate === true)).toHaveLength(1)
    expect(mockState.triageCalls).toHaveLength(1)
    expect(mockState.ingestCalls).toHaveLength(1)
  })

  it('acknowledges non-completed events without calling triage/ingest', async () => {
    const rawBody = JSON.stringify(
      makeCompletedEvent({ id: 'evt_failed_01', type: 'monitor.run.failed', status: 'failed' }),
    )
    const ts = Math.floor(Date.now() / 1000)
    const sig = signHeader(SYNTHETIC_SECRET_ALPHA, ts, rawBody)

    const res = await webhookPost(buildReq(rawBody, sig))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      ok: true,
      ignored: true,
      eventType: 'monitor.run.failed',
    })
    expect(mockState.triageCalls).toHaveLength(0)
    expect(mockState.ingestCalls).toHaveLength(0)
  })

  it('returns 401 for bad signature, stale timestamp, and unknown monitorId', async () => {
    const rawBody = JSON.stringify(makeCompletedEvent())
    const ts = Math.floor(Date.now() / 1000)

    const badSig = await webhookPost(buildReq(rawBody, signHeader(SYNTHETIC_SECRET_BETA, ts, rawBody)))
    expect(badSig.status).toBe(401)

    const stale = await webhookPost(buildReq(rawBody, signHeader(SYNTHETIC_SECRET_ALPHA, ts - 600, rawBody)))
    expect(stale.status).toBe(401)

    const unknownBody = JSON.stringify(makeCompletedEvent({ monitorId: 'mon_unknown' }))
    const unknown = await webhookPost(buildReq(unknownBody, signHeader(SYNTHETIC_SECRET_ALPHA, ts, unknownBody)))
    expect(unknown.status).toBe(401)
  })

  it('returns 503 when no webhook secrets are configured', async () => {
    delete process.env.EXA_MONITOR_WEBHOOK_SECRETS
    delete process.env.EXA_WEBHOOK_SECRET

    const rawBody = JSON.stringify(makeCompletedEvent())
    const ts = Math.floor(Date.now() / 1000)
    const res = await webhookPost(buildReq(rawBody, signHeader(SYNTHETIC_SECRET_ALPHA, ts, rawBody)))
    expect(res.status).toBe(503)
  })
})

describe('POST /api/admin/webcrawl/exa route protection', () => {
  it('rejects requests carrying only legacy x-exa-webhook-secret header', async () => {
    mockState.isAdmin = false
    mockState.cronAuthorized = false
    process.env.EXA_WEBHOOK_SECRET = SYNTHETIC_SECRET_ALPHA

    const req = new NextRequest('https://synthszr.example/api/admin/webcrawl/exa', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-exa-webhook-secret': SYNTHETIC_SECRET_ALPHA,
      },
      body: JSON.stringify({ results: [] }),
    })

    const res = await adminExaPost(req)
    expect(res.status).toBe(401)
    delete process.env.EXA_WEBHOOK_SECRET
  })
})
