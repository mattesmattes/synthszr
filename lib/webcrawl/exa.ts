/**
 * Exa Monitors webhook (`monitor-event.v1`) verification, parsing, and helpers.
 * Pure module — safe to unit-test offline without network or Supabase access.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { sanitizeUrl } from '@/lib/utils/url-sanitizer'
import type { ExtractedPage } from '@/lib/webcrawl/types'

export const EXA_SIGNATURE_TOLERANCE_SEC = 300
export const EXA_PROCESSED_EVENTS_KEY = 'webcrawl_exa_processed_events'

export interface ExaHit {
  url?: string
  title?: string
  text?: string
  publishedDate?: string
  highlights?: string[]
}

const ExaHitSchema = z
  .object({
    url: z.string().optional(),
    title: z.string().optional(),
    text: z.string().optional(),
    publishedDate: z.string().optional(),
    highlights: z.array(z.string()).optional(),
  })
  .passthrough()

const ExaMonitorOutputSchema = z
  .object({
    content: z.string().nullable().optional(),
    results: z.array(ExaHitSchema).nullable().optional(),
    grounding: z.unknown().optional(),
  })
  .passthrough()

export const ExaMonitorEventSchema = z
  .object({
    id: z.string().min(1),
    object: z.literal('event').optional(),
    type: z.string().min(1),
    createdAt: z.string().optional(),
    data: z
      .object({
        id: z.string().optional(),
        monitorId: z.string().min(1).optional(),
        status: z.string().optional(),
        type: z.string().optional(),
        output: ExaMonitorOutputSchema.nullable().optional(),
        failReason: z.string().nullable().optional(),
      })
      .passthrough(),
  })
  .passthrough()

export type ExaMonitorEvent = z.infer<typeof ExaMonitorEventSchema>

export function hitsToPages(hits: ExaHit[]): ExtractedPage[] {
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

export function parseExaSignatureHeader(
  header: string | null,
): { timestamp: number; signatures: string[] } | null {
  if (!header || typeof header !== 'string') return null
  let timestamp: number | null = null
  const signatures: string[] = []

  for (const part of header.split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx <= 0) continue
    const key = trimmed.slice(0, eqIdx).trim()
    const value = trimmed.slice(eqIdx + 1).trim()

    if (key === 't') {
      if (!/^\d+$/.test(value)) return null
      const parsed = Number(value)
      if (!Number.isSafeInteger(parsed) || parsed <= 0) return null
      if (timestamp !== null && timestamp !== parsed) return null
      timestamp = parsed
    } else if (key === 'v1') {
      if (/^[0-9a-fA-F]{64}$/.test(value)) {
        signatures.push(value.toLowerCase())
      }
    }
  }

  if (timestamp === null || signatures.length === 0) return null
  return { timestamp, signatures }
}

export function computeExaSignature(secret: string, timestamp: number, rawBody: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex')
}

export interface VerifyExaSignatureResult {
  ok: boolean
  reason?: 'missing_or_malformed' | 'timestamp_out_of_range' | 'missing_secret' | 'signature_mismatch'
  timestamp?: number
}

export function verifyExaWebhookSignature(params: {
  signatureHeader: string | null
  rawBody: string
  secret: string | null
  nowSec?: number
  toleranceSec?: number
}): VerifyExaSignatureResult {
  const parsed = parseExaSignatureHeader(params.signatureHeader)
  if (!parsed) {
    return { ok: false, reason: 'missing_or_malformed' }
  }

  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000)
  const toleranceSec = params.toleranceSec ?? EXA_SIGNATURE_TOLERANCE_SEC
  if (Math.abs(nowSec - parsed.timestamp) > toleranceSec) {
    return { ok: false, reason: 'timestamp_out_of_range', timestamp: parsed.timestamp }
  }

  if (!params.secret) {
    return { ok: false, reason: 'missing_secret', timestamp: parsed.timestamp }
  }

  const expectedHex = computeExaSignature(params.secret, parsed.timestamp, params.rawBody)
  const expectedBuf = Buffer.from(expectedHex, 'hex')

  let matched = false
  for (const candidateHex of parsed.signatures) {
    const candidateBuf = Buffer.from(candidateHex, 'hex')
    if (candidateBuf.length === expectedBuf.length && timingSafeEqual(candidateBuf, expectedBuf)) {
      matched = true
    }
  }

  return matched
    ? { ok: true, timestamp: parsed.timestamp }
    : { ok: false, reason: 'signature_mismatch', timestamp: parsed.timestamp }
}

export function resolveExaWebhookSecret(
  monitorId: string | null,
  env: { EXA_MONITOR_WEBHOOK_SECRETS?: string; EXA_WEBHOOK_SECRET?: string } = {
    EXA_MONITOR_WEBHOOK_SECRETS: process.env.EXA_MONITOR_WEBHOOK_SECRETS,
    EXA_WEBHOOK_SECRET: process.env.EXA_WEBHOOK_SECRET,
  },
): { secret: string | null; configured: boolean } {
  const rawMap = env.EXA_MONITOR_WEBHOOK_SECRETS?.trim()
  if (rawMap) {
    let parsed: unknown
    try {
      parsed = JSON.parse(rawMap)
    } catch {
      return { secret: null, configured: false }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { secret: null, configured: false }
    }
    const record = parsed as Record<string, unknown>
    const hasValidEntry = Object.entries(record).some(
      ([k, v]) => k.trim().length > 0 && typeof v === 'string' && v.trim().length > 0,
    )
    if (!hasValidEntry) {
      return { secret: null, configured: false }
    }
    if (monitorId && Object.prototype.hasOwnProperty.call(record, monitorId)) {
      const value = record[monitorId]
      if (typeof value === 'string' && value.trim().length > 0) {
        return { secret: value.trim(), configured: true }
      }
    }
    // Fail closed when a monitor secret map is configured: never fall back to a global secret
    return { secret: null, configured: true }
  }

  const fallback = env.EXA_WEBHOOK_SECRET?.trim()
  if (fallback) {
    return { secret: fallback, configured: true }
  }
  return { secret: null, configured: false }
}

export function parseExaMonitorEvent(rawJson: unknown): ExaMonitorEvent | null {
  const result = ExaMonitorEventSchema.safeParse(rawJson)
  return result.success ? result.data : null
}

export function extractExaMonitorPages(event: ExaMonitorEvent): ExtractedPage[] {
  const results = event.data?.output?.results
  if (!Array.isArray(results)) return []
  return hitsToPages(results)
}

export function buildExaEventDedupKey(event: ExaMonitorEvent): string | null {
  if (typeof event.id === 'string' && event.id.trim()) return event.id.trim()
  if (typeof event.data?.id === 'string' && event.data.id.trim()) return `run:${event.data.id.trim()}`
  return null
}
